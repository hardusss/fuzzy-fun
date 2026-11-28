use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    instructions::transfer_from_vault,
    state::{Game, GameStatus, Player},
};

#[derive(Accounts)]
pub struct Refund<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    pub game: Account<'info, Game>,

    #[account(mut, seeds = [VAULT_SEED, game.key().as_ref()], bump = game.vault_bump)]
    pub vault: SystemAccount<'info>,

    // Closing the ticket is what stops a second refund: there is nothing left to refund with.
    #[account(
        mut,
        close = player,
        seeds = [PLAYER_SEED, game.key().as_ref(), player.key().as_ref()],
        bump = ticket.bump
    )]
    pub ticket: Account<'info, Player>,

    pub system_program: Program<'info, System>,
}

pub fn handle_refund(ctx: Context<Refund>) -> Result<()> {
    let game = &ctx.accounts.game;

    let allowed = match game.status {
        GameStatus::Cancelled => true,
        // The host never settled: after the delay the players help themselves.
        GameStatus::Open => {
            let deadline = game
                .start_time
                .checked_add(game.refund_delay)
                .ok_or(ErrorCode::MathOverflow)?;
            Clock::get()?.unix_timestamp >= deadline
        }
        GameStatus::Settled => false,
    };
    require!(allowed, ErrorCode::RefundNotAvailable);

    transfer_from_vault(
        &ctx.accounts.vault.to_account_info(),
        &ctx.accounts.player.to_account_info(),
        &game.key(),
        game.vault_bump,
        game.entry_fee,
    )
}
