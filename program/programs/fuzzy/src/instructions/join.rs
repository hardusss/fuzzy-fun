use anchor_lang::prelude::*;
use anchor_lang::system_program::{self, Transfer};

use crate::{
    constants::*,
    error::ErrorCode,
    state::{Game, GameStatus, Player},
};

#[derive(Accounts)]
pub struct Join<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    #[account(mut)]
    pub game: Account<'info, Game>,

    #[account(mut, seeds = [VAULT_SEED, game.key().as_ref()], bump = game.vault_bump)]
    pub vault: SystemAccount<'info>,

    // `init` fails if this ticket already exists: that is the double-join guard.
    #[account(
        init,
        payer = player,
        space = 8 + Player::INIT_SPACE,
        seeds = [PLAYER_SEED, game.key().as_ref(), player.key().as_ref()],
        bump
    )]
    pub ticket: Account<'info, Player>,

    pub system_program: Program<'info, System>,
}

pub fn handle_join(ctx: Context<Join>) -> Result<()> {
    let game = &mut ctx.accounts.game;
    require!(game.status == GameStatus::Open, ErrorCode::GameNotOpen);
    require!(
        Clock::get()?.unix_timestamp < game.start_time,
        ErrorCode::GameAlreadyStarted
    );

    // The player signed the transaction, so this transfer needs no extra seeds.
    system_program::transfer(
        CpiContext::new(
            system_program::ID,
            Transfer {
                from: ctx.accounts.player.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
            },
        ),
        game.entry_fee,
    )?;

    let ticket = &mut ctx.accounts.ticket;
    ticket.game = game.key();
    ticket.wallet = ctx.accounts.player.key();
    ticket.bump = ctx.bumps.ticket;

    game.player_count = game
        .player_count
        .checked_add(1)
        .ok_or(ErrorCode::MathOverflow)?;
    Ok(())
}
