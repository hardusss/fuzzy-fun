pub mod constants;
pub mod error;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use constants::*;
pub use instructions::*;
pub use state::*;

declare_id!("96ZDRCYDsFJ1CfF3Kh9MZcgA2kwg9BwiT9xUS16CVVRy");

// A safe with five doors. It knows nothing about questions, answers or X.
// It knows who paid, when the game starts, and whom the agent may pay.
#[program]
pub mod fuzzy {
    use super::*;

    // The agent opens a game. `game_id` lets one agent run many games.
    pub fn create_game(
        ctx: Context<CreateGame>,
        game_id: u64,
        entry_fee: u64,
        start_time: i64,
        refund_delay: i64,
    ) -> Result<()> {
        crate::instructions::create_game::handle_create_game(
            ctx,
            game_id,
            entry_fee,
            start_time,
            refund_delay,
        )
    }

    // A player pays the entry into the vault and gets a ticket. Before the start only.
    pub fn join(ctx: Context<Join>) -> Result<()> {
        crate::instructions::join::handle_join(ctx)
    }

    // A player takes the entry back and gives up the ticket. Before the start only.
    pub fn leave(ctx: Context<Leave>) -> Result<()> {
        crate::instructions::leave::handle_leave(ctx)
    }

    // The agent pays the winners (remaining accounts: [ticket, wallet] pairs sorted by
    // wallet). 10% and the remainder go to the treasury. No winners cancels the game.
    pub fn settle<'info>(ctx: Context<'info, Settle<'info>>) -> Result<()> {
        crate::instructions::settle::handle_settle(ctx)
    }

    // A player takes the entry back from a cancelled game, or from one the agent
    // did not settle within `refund_delay` after the start.
    pub fn refund(ctx: Context<Refund>) -> Result<()> {
        crate::instructions::refund::handle_refund(ctx)
    }
}
