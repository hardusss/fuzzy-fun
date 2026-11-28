use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    instructions::transfer_from_vault,
    state::{Game, GameStatus, Player},
};

#[derive(Accounts)]
pub struct Leave<'info> {
    #[account(mut)]
    pub player: Signer<'info>,

    #[account(mut)]
    pub game: Account<'info, Game>,

    #[account(mut, seeds = [VAULT_SEED, game.key().as_ref()], bump = game.vault_bump)]
    pub vault: SystemAccount<'info>,

    // Closing the ticket returns its rent to the player.
    #[account(
        mut,
        close = player,
        seeds = [PLAYER_SEED, game.key().as_ref(), player.key().as_ref()],
        bump = ticket.bump
    )]
    pub ticket: Account<'info, Player>,

    pub system_program: Program<'info, System>,
}

pub fn handle_leave(ctx: Context<Leave>) -> Result<()> {
    let game = &mut ctx.accounts.game;
    require!(game.status == GameStatus::Open, ErrorCode::GameNotOpen);
    require!(
        Clock::get()?.unix_timestamp < game.start_time,
        ErrorCode::GameAlreadyStarted
    );

    transfer_from_vault(
        &ctx.accounts.vault.to_account_info(),
        &ctx.accounts.player.to_account_info(),
        &game.key(),
        game.vault_bump,
        game.entry_fee,
    )?;

    game.player_count = game
        .player_count
        .checked_sub(1)
        .ok_or(ErrorCode::MathOverflow)?;
    Ok(())
}
