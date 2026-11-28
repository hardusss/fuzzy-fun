use anchor_lang::prelude::*;

use crate::{
    constants::*,
    error::ErrorCode,
    state::{Game, GameStatus},
};

#[derive(Accounts)]
#[instruction(game_id: u64)]
pub struct CreateGame<'info> {
    // The agent. Pays the rent of the game account.
    #[account(mut)]
    pub host: Signer<'info>,

    #[account(
        init,
        payer = host,
        space = 8 + Game::INIT_SPACE,
        seeds = [GAME_SEED, host.key().as_ref(), &game_id.to_le_bytes()],
        bump
    )]
    pub game: Account<'info, Game>,

    // Holds the players' SOL, apart from the rent of the game account.
    // Nothing is written to it here; it only needs its bump recorded.
    #[account(seeds = [VAULT_SEED, game.key().as_ref()], bump)]
    pub vault: SystemAccount<'info>,

    /// CHECK: only its address is stored; it receives lamports in `settle`.
    pub treasury: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handle_create_game(
    ctx: Context<CreateGame>,
    game_id: u64,
    entry_fee: u64,
    start_time: i64,
    refund_delay: i64,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(start_time > now, ErrorCode::StartTimeInPast);
    require!(refund_delay >= 0, ErrorCode::InvalidRefundDelay);

    // The vault starts empty. The first entry has to make it rent-exempt on its own,
    // or that first transfer would be rejected by the runtime.
    let vault_rent = Rent::get()?.minimum_balance(0);
    require!(entry_fee >= vault_rent, ErrorCode::EntryFeeTooLow);

    let game = &mut ctx.accounts.game;
    game.host = ctx.accounts.host.key();
    game.treasury = ctx.accounts.treasury.key();
    game.game_id = game_id;
    game.entry_fee = entry_fee;
    game.start_time = start_time;
    game.refund_delay = refund_delay;
    game.player_count = 0;
    game.status = GameStatus::Open;
    game.bump = ctx.bumps.game;
    game.vault_bump = ctx.bumps.vault;
    Ok(())
}
