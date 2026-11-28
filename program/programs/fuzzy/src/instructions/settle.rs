use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    instructions::transfer_from_vault,
    state::{Game, GameStatus, Player},
};

#[derive(Accounts)]
pub struct Settle<'info> {
    // Only the agent of this game: enforced by `has_one = host` below.
    pub host: Signer<'info>,

    #[account(mut, has_one = host, has_one = treasury)]
    pub game: Account<'info, Game>,

    #[account(mut, seeds = [VAULT_SEED, game.key().as_ref()], bump = game.vault_bump)]
    pub vault: SystemAccount<'info>,

    /// CHECK: must be the treasury recorded in the game (`has_one = treasury`).
    #[account(mut)]
    pub treasury: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    // remaining_accounts: the winners, as pairs [ticket, wallet (writable)],
    // sorted by wallet key in ascending order.
}

pub fn handle_settle<'info>(ctx: Context<'info, Settle<'info>>) -> Result<()> {
    let game_key = ctx.accounts.game.key();
    let vault_bump = ctx.accounts.game.vault_bump;
    let vault = ctx.accounts.vault.to_account_info();

    require!(
        ctx.accounts.game.status == GameStatus::Open,
        ErrorCode::GameNotOpen
    );
    require!(
        Clock::get()?.unix_timestamp >= ctx.accounts.game.start_time,
        ErrorCode::GameNotStarted
    );

    let pairs = ctx.remaining_accounts;
    require!(pairs.len() % 2 == 0, ErrorCode::InvalidWinnerAccounts);
    let winners = (pairs.len() / 2) as u64;

    // Nobody made it: pay nothing and let every player take their entry back.
    if winners == 0 {
        ctx.accounts.game.status = GameStatus::Cancelled;
        return Ok(());
    }

    let pot = vault.lamports();
    let fee = pot
        .checked_mul(FEE_BPS)
        .ok_or(ErrorCode::MathOverflow)?
        .checked_div(BPS_DENOMINATOR)
        .ok_or(ErrorCode::MathOverflow)?;
    let share = pot
        .checked_sub(fee)
        .ok_or(ErrorCode::MathOverflow)?
        .checked_div(winners)
        .ok_or(ErrorCode::MathOverflow)?;

    let mut previous: Option<Pubkey> = None;
    for pair in pairs.chunks(2) {
        let ticket_info = &pair[0];
        let wallet_info = &pair[1];

        // The ticket must be an account of this program holding a Player of this game.
        // Account::try_from checks the owner and the 8-byte discriminator.
        let ticket: Account<Player> =
            Account::try_from(ticket_info).map_err(|_| error!(ErrorCode::InvalidPlayerTicket))?;
        require_keys_eq!(ticket.game, game_key, ErrorCode::InvalidPlayerTicket);
        require_keys_eq!(ticket.wallet, wallet_info.key(), ErrorCode::WalletMismatch);

        // Strictly ascending wallets: the same winner cannot appear twice.
        if let Some(prev) = previous {
            require!(wallet_info.key() > prev, ErrorCode::WinnersNotSorted);
        }
        previous = Some(wallet_info.key());

        transfer_from_vault(&vault, wallet_info, &game_key, vault_bump, share)?;
    }

    // The fee plus the remainder of the split: everything still in the vault.
    // Sending the actual balance empties the vault exactly, with no lamport left behind.
    transfer_from_vault(
        &vault,
        &ctx.accounts.treasury.to_account_info(),
        &game_key,
        vault_bump,
        vault.lamports(),
    )?;

    ctx.accounts.game.status = GameStatus::Settled;
    Ok(())
}
