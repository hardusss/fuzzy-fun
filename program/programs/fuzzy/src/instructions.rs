pub mod create_game;
pub mod join;
pub mod leave;
pub mod refund;
pub mod settle;

pub use create_game::*;
pub use join::*;
pub use leave::*;
pub use refund::*;
pub use settle::*;

use anchor_lang::prelude::*;
use anchor_lang::system_program::{self, Transfer};

use crate::constants::VAULT_SEED;

// Moves lamports out of the vault. The vault is a PDA with no private key, so the
// program signs for it with the seeds the vault was derived from.
pub fn transfer_from_vault<'info>(
    vault: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    game: &Pubkey,
    vault_bump: u8,
    lamports: u64,
) -> Result<()> {
    if lamports == 0 {
        return Ok(());
    }
    let bump = [vault_bump];
    let seeds: &[&[u8]] = &[VAULT_SEED, game.as_ref(), &bump];
    let signer = &[seeds];
    system_program::transfer(
        CpiContext::new_with_signer(
            system_program::ID,
            Transfer {
                from: vault.clone(),
                to: to.clone(),
            },
            signer,
        ),
        lamports,
    )
}
