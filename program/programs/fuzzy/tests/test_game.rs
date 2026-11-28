// Runs the compiled program in LiteSVM. Build first:  cargo build-sbf  (or anchor build)
use {
    anchor_lang::{
        prelude::{AccountMeta, Clock, Pubkey},
        solana_program::{instruction::Instruction, system_program},
        AccountDeserialize, InstructionData, ToAccountMetas,
    },
    fuzzy::{
        constants::{GAME_SEED, PLAYER_SEED, VAULT_SEED},
        error::ErrorCode,
        state::{Game, GameStatus, Player},
    },
    litesvm::{types::FailedTransactionMetadata, LiteSVM},
    solana_keypair::Keypair,
    solana_message::{Message, VersionedMessage},
    solana_signer::Signer,
    solana_transaction::versioned::VersionedTransaction,
};

const SOL: u64 = 1_000_000_000;
const ENTRY_FEE: u64 = SOL / 20; // 0.05 SOL
const NOW: i64 = 1_800_000_000;
const STARTS_IN: i64 = 600;
const REFUND_DELAY: i64 = 24 * 60 * 60;
const GAME_ID: u64 = 7;

// Anchor numbers a program's own errors from 6000, in declaration order.
fn code(error: ErrorCode) -> String {
    format!("Custom({})", 6000 + error as u32)
}

// Anchor's built-in "has_one constraint was violated".
const HAS_ONE: &str = "Custom(2001)";

struct World {
    svm: LiteSVM,
    host: Keypair,
    treasury: Pubkey,
    game: Pubkey,
    vault: Pubkey,
}

type TxResult = Result<(), FailedTransactionMetadata>;

impl World {
    // A fresh chain with one open game that starts in STARTS_IN seconds.
    fn new() -> Self {
        let mut svm = LiteSVM::new();
        let bytes = include_bytes!(concat!(env!("CARGO_TARGET_TMPDIR"), "/../deploy/fuzzy.so"));
        svm.add_program(fuzzy::id(), bytes).unwrap();

        let host = Keypair::new();
        svm.airdrop(&host.pubkey(), 10 * SOL).unwrap();
        let treasury = Pubkey::new_unique();

        let game = Pubkey::find_program_address(
            &[GAME_SEED, host.pubkey().as_ref(), &GAME_ID.to_le_bytes()],
            &fuzzy::id(),
        )
        .0;
        let vault = Pubkey::find_program_address(&[VAULT_SEED, game.as_ref()], &fuzzy::id()).0;

        let mut world = World { svm, host, treasury, game, vault };
        world.set_time(NOW);

        let host = world.host.insecure_clone();
        world
            .send(
                Instruction::new_with_bytes(
                    fuzzy::id(),
                    &fuzzy::instruction::CreateGame {
                        game_id: GAME_ID,
                        entry_fee: ENTRY_FEE,
                        start_time: NOW + STARTS_IN,
                        refund_delay: REFUND_DELAY,
                    }
                    .data(),
                    fuzzy::accounts::CreateGame {
                        host: host.pubkey(),
                        game,
                        vault,
                        treasury,
                        system_program: system_program::ID,
                    }
                    .to_account_metas(None),
                ),
                &host,
            )
            .expect("create_game");
        world
    }

    fn set_time(&mut self, unix_timestamp: i64) {
        let mut clock: Clock = self.svm.get_sysvar();
        clock.unix_timestamp = unix_timestamp;
        self.svm.set_sysvar(&clock);
    }

    // One instruction, signed and paid for by `signer`.
    fn send(&mut self, instruction: Instruction, signer: &Keypair) -> TxResult {
        // A new blockhash every time, so repeating an instruction is a new transaction
        // and reaches the program instead of being dropped as a duplicate.
        self.svm.expire_blockhash();
        let message = Message::new_with_blockhash(
            &[instruction],
            Some(&signer.pubkey()),
            &self.svm.latest_blockhash(),
        );
        let tx = VersionedTransaction::try_new(VersionedMessage::Legacy(message), &[signer]).unwrap();
        self.svm.send_transaction(tx).map(|_| ())
    }

    fn player(&mut self) -> Keypair {
        let player = Keypair::new();
        self.svm.airdrop(&player.pubkey(), SOL).unwrap();
        player
    }

    fn ticket(&self, wallet: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(
            &[PLAYER_SEED, self.game.as_ref(), wallet.as_ref()],
            &fuzzy::id(),
        )
        .0
    }

    fn balance(&self, address: &Pubkey) -> u64 {
        self.svm.get_balance(address).unwrap_or(0)
    }

    fn game_state(&self) -> Game {
        let account = self.svm.get_account(&self.game).unwrap();
        Game::try_deserialize(&mut account.data.as_slice()).unwrap()
    }

    fn join(&mut self, player: &Keypair) -> TxResult {
        let ix = Instruction::new_with_bytes(
            fuzzy::id(),
            &fuzzy::instruction::Join {}.data(),
            fuzzy::accounts::Join {
                player: player.pubkey(),
                game: self.game,
                vault: self.vault,
                ticket: self.ticket(&player.pubkey()),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        );
        self.send(ix, player)
    }

    fn leave(&mut self, player: &Keypair) -> TxResult {
        let ix = Instruction::new_with_bytes(
            fuzzy::id(),
            &fuzzy::instruction::Leave {}.data(),
            fuzzy::accounts::Leave {
                player: player.pubkey(),
                game: self.game,
                vault: self.vault,
                ticket: self.ticket(&player.pubkey()),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        );
        self.send(ix, player)
    }

    fn refund(&mut self, player: &Keypair) -> TxResult {
        let ix = Instruction::new_with_bytes(
            fuzzy::id(),
            &fuzzy::instruction::Refund {}.data(),
            fuzzy::accounts::Refund {
                player: player.pubkey(),
                game: self.game,
                vault: self.vault,
                ticket: self.ticket(&player.pubkey()),
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        );
        self.send(ix, player)
    }

    // `winners` are (ticket, wallet) pairs, passed exactly as given.
    fn settle_as(&mut self, signer: &Keypair, winners: &[(Pubkey, Pubkey)]) -> TxResult {
        let mut accounts = fuzzy::accounts::Settle {
            host: signer.pubkey(),
            game: self.game,
            vault: self.vault,
            treasury: self.treasury,
            system_program: system_program::ID,
        }
        .to_account_metas(None);
        for (ticket, wallet) in winners {
            accounts.push(AccountMeta::new_readonly(*ticket, false));
            accounts.push(AccountMeta::new(*wallet, false));
        }
        let ix = Instruction::new_with_bytes(fuzzy::id(), &fuzzy::instruction::Settle {}.data(), accounts);
        self.send(ix, signer)
    }

    // Settles as the real host, with the winners' real tickets, sorted as the program wants.
    fn settle(&mut self, winners: &[Pubkey]) -> TxResult {
        let mut sorted = winners.to_vec();
        sorted.sort();
        let pairs: Vec<_> = sorted.iter().map(|w| (self.ticket(w), *w)).collect();
        let host = self.host.insecure_clone();
        self.settle_as(&host, &pairs)
    }
}

fn assert_fails_with(result: TxResult, expected: &str) {
    let error = result.expect_err("the transaction should have failed");
    let text = format!("{:?}", error.err);
    assert!(text.contains(expected), "expected {expected}, got {text}");
}

// 1. Two joined, one won: the winner gets 90%, the treasury 10%, the vault is empty.
#[test]
fn winner_gets_ninety_percent_and_treasury_ten() {
    let mut w = World::new();
    let alice = w.player();
    let bob = w.player();
    w.join(&alice).unwrap();
    w.join(&bob).unwrap();
    assert_eq!(w.balance(&w.vault), 2 * ENTRY_FEE);
    assert_eq!(w.game_state().player_count, 2);

    let alice_before = w.balance(&alice.pubkey());
    w.set_time(NOW + STARTS_IN);
    w.settle(&[alice.pubkey()]).unwrap();

    let pot = 2 * ENTRY_FEE;
    assert_eq!(w.balance(&alice.pubkey()) - alice_before, pot * 9 / 10);
    assert_eq!(w.balance(&w.treasury), pot / 10);
    assert_eq!(w.balance(&w.vault), 0);
    assert_eq!(w.game_state().status, GameStatus::Settled);
}

// The equal split leaves a remainder: it goes to the treasury and the vault still ends at zero.
#[test]
fn remainder_of_the_split_goes_to_treasury() {
    let mut w = World::new();
    let players: Vec<Keypair> = (0..8).map(|_| w.player()).collect();
    for p in &players {
        w.join(p).unwrap();
    }
    let winners: Vec<Pubkey> = players[..7].iter().map(|p| p.pubkey()).collect();
    let before: Vec<u64> = winners.iter().map(|k| w.balance(k)).collect();

    w.set_time(NOW + STARTS_IN + 1);
    w.settle(&winners).unwrap();

    let pot = 8 * ENTRY_FEE;
    let share = (pot - pot / 10) / 7;
    for (key, old) in winners.iter().zip(before) {
        assert_eq!(w.balance(key) - old, share);
    }
    assert_eq!(w.balance(&w.treasury), pot - 7 * share);
    assert!(w.balance(&w.treasury) > pot / 10, "this pot does not split evenly");
    assert_eq!(w.balance(&w.vault), 0);
}

// 2. Joining twice with the same wallet fails.
#[test]
fn second_join_with_the_same_wallet_fails() {
    let mut w = World::new();
    let alice = w.player();
    w.join(&alice).unwrap();
    assert!(w.join(&alice).is_err());
    assert_eq!(w.balance(&w.vault), ENTRY_FEE);
    assert_eq!(w.game_state().player_count, 1);
}

#[test]
fn join_after_the_start_fails() {
    let mut w = World::new();
    let alice = w.player();
    w.set_time(NOW + STARTS_IN);
    assert_fails_with(w.join(&alice), &code(ErrorCode::GameAlreadyStarted));
}

#[test]
fn leave_returns_the_entry_and_the_ticket_rent() {
    let mut w = World::new();
    let alice = w.player();
    let before = w.balance(&alice.pubkey());
    w.join(&alice).unwrap();
    w.leave(&alice).unwrap();

    // Only the two network fees are gone.
    assert_eq!(before - w.balance(&alice.pubkey()), 2 * 5_000);
    assert_eq!(w.balance(&w.vault), 0);
    assert_eq!(w.game_state().player_count, 0);
    assert!(w.svm.get_account(&w.ticket(&alice.pubkey())).map_or(true, |a| a.lamports == 0));

    // And after the start it is too late to leave.
    w.join(&alice).unwrap();
    w.set_time(NOW + STARTS_IN);
    assert_fails_with(w.leave(&alice), &code(ErrorCode::GameAlreadyStarted));
}

// 3. Settling as anyone but the host fails.
#[test]
fn settle_by_someone_else_fails() {
    let mut w = World::new();
    let alice = w.player();
    w.join(&alice).unwrap();
    w.set_time(NOW + STARTS_IN);

    let impostor = w.player();
    let pairs = [(w.ticket(&alice.pubkey()), alice.pubkey())];
    assert_fails_with(w.settle_as(&impostor, &pairs), HAS_ONE);

    // A player cannot settle in their own favor either.
    assert_fails_with(w.settle_as(&alice, &pairs), HAS_ONE);
    assert_eq!(w.balance(&w.vault), ENTRY_FEE);
}

#[test]
fn settle_before_the_start_fails() {
    let mut w = World::new();
    let alice = w.player();
    w.join(&alice).unwrap();
    assert_fails_with(w.settle(&[alice.pubkey()]), &code(ErrorCode::GameNotStarted));
}

// 4. Settling to a wallet that has no ticket fails.
#[test]
fn settle_to_a_wallet_without_a_ticket_fails() {
    let mut w = World::new();
    let alice = w.player();
    let stranger = w.player();
    w.join(&alice).unwrap();
    w.set_time(NOW + STARTS_IN);
    let host = w.host.insecure_clone();

    // The stranger's own ticket address: nothing was ever created there.
    let missing = [(w.ticket(&stranger.pubkey()), stranger.pubkey())];
    assert_fails_with(w.settle_as(&host, &missing), &code(ErrorCode::InvalidPlayerTicket));

    // A real ticket, but somebody else's wallet.
    let borrowed = [(w.ticket(&alice.pubkey()), stranger.pubkey())];
    assert_fails_with(w.settle_as(&host, &borrowed), &code(ErrorCode::WalletMismatch));

    // Something that is not a ticket at all.
    let not_a_ticket = [(w.game, stranger.pubkey())];
    assert_fails_with(w.settle_as(&host, &not_a_ticket), &code(ErrorCode::InvalidPlayerTicket));

    assert_eq!(w.balance(&w.vault), ENTRY_FEE);
    assert_eq!(w.game_state().status, GameStatus::Open);
}

#[test]
fn the_same_winner_twice_fails() {
    let mut w = World::new();
    let alice = w.player();
    let bob = w.player();
    w.join(&alice).unwrap();
    w.join(&bob).unwrap();
    w.set_time(NOW + STARTS_IN);
    let host = w.host.insecure_clone();

    let pair = (w.ticket(&alice.pubkey()), alice.pubkey());
    assert_fails_with(w.settle_as(&host, &[pair, pair]), &code(ErrorCode::WinnersNotSorted));

    // Descending order is rejected as well.
    let mut both = vec![alice.pubkey(), bob.pubkey()];
    both.sort();
    both.reverse();
    let pairs: Vec<_> = both.iter().map(|k| (w.ticket(k), *k)).collect();
    assert_fails_with(w.settle_as(&host, &pairs), &code(ErrorCode::WinnersNotSorted));
    assert_eq!(w.balance(&w.vault), 2 * ENTRY_FEE);
}

// A ticket from another game of the same host does not count.
#[test]
fn a_ticket_from_another_game_fails() {
    let mut w = World::new();
    let alice = w.player();
    w.join(&alice).unwrap();

    // A second game by the same host, which alice also joins.
    let host = w.host.insecure_clone();
    let other_id: u64 = GAME_ID + 1;
    let other_game = Pubkey::find_program_address(
        &[GAME_SEED, host.pubkey().as_ref(), &other_id.to_le_bytes()],
        &fuzzy::id(),
    )
    .0;
    let other_vault = Pubkey::find_program_address(&[VAULT_SEED, other_game.as_ref()], &fuzzy::id()).0;
    w.send(
        Instruction::new_with_bytes(
            fuzzy::id(),
            &fuzzy::instruction::CreateGame {
                game_id: other_id,
                entry_fee: ENTRY_FEE,
                start_time: NOW + STARTS_IN,
                refund_delay: REFUND_DELAY,
            }
            .data(),
            fuzzy::accounts::CreateGame {
                host: host.pubkey(),
                game: other_game,
                vault: other_vault,
                treasury: w.treasury,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        ),
        &host,
    )
    .unwrap();
    let bob = w.player();
    let bob_other_ticket =
        Pubkey::find_program_address(&[PLAYER_SEED, other_game.as_ref(), bob.pubkey().as_ref()], &fuzzy::id()).0;
    w.send(
        Instruction::new_with_bytes(
            fuzzy::id(),
            &fuzzy::instruction::Join {}.data(),
            fuzzy::accounts::Join {
                player: bob.pubkey(),
                game: other_game,
                vault: other_vault,
                ticket: bob_other_ticket,
                system_program: system_program::ID,
            }
            .to_account_metas(None),
        ),
        &bob,
    )
    .unwrap();

    // Bob paid for the other game; he cannot be paid from this one.
    w.set_time(NOW + STARTS_IN);
    assert_fails_with(
        w.settle_as(&host, &[(bob_other_ticket, bob.pubkey())]),
        &code(ErrorCode::InvalidPlayerTicket),
    );
    assert_eq!(w.balance(&w.vault), ENTRY_FEE);
}

// 5. A second settle fails.
#[test]
fn second_settle_fails() {
    let mut w = World::new();
    let alice = w.player();
    let bob = w.player();
    w.join(&alice).unwrap();
    w.join(&bob).unwrap();
    w.set_time(NOW + STARTS_IN);

    w.settle(&[alice.pubkey()]).unwrap();
    assert_fails_with(w.settle(&[alice.pubkey()]), &code(ErrorCode::GameNotOpen));
    assert_fails_with(w.settle(&[bob.pubkey()]), &code(ErrorCode::GameNotOpen));
    // Nobody can refund out of a settled game.
    assert_fails_with(w.refund(&bob), &code(ErrorCode::RefundNotAvailable));
}

// 6. Refund before the deadline fails, after it passes.
#[test]
fn refund_only_after_the_deadline() {
    let mut w = World::new();
    let alice = w.player();
    let before = w.balance(&alice.pubkey());
    w.join(&alice).unwrap();

    assert_fails_with(w.refund(&alice), &code(ErrorCode::RefundNotAvailable));
    w.set_time(NOW + STARTS_IN + REFUND_DELAY - 1);
    assert_fails_with(w.refund(&alice), &code(ErrorCode::RefundNotAvailable));

    w.set_time(NOW + STARTS_IN + REFUND_DELAY);
    w.refund(&alice).unwrap();

    // Entry and ticket rent are back; only network fees were spent (join + 2 failed + refund).
    assert_eq!(before - w.balance(&alice.pubkey()), 4 * 5_000);
    assert_eq!(w.balance(&w.vault), 0);

    // The ticket is gone, so there is nothing to refund twice.
    assert!(w.refund(&alice).is_err());
}

// No winners: the game is cancelled and everyone takes their entry back at once.
#[test]
fn no_winners_cancels_and_everyone_refunds() {
    let mut w = World::new();
    let alice = w.player();
    let bob = w.player();
    w.join(&alice).unwrap();
    w.join(&bob).unwrap();
    w.set_time(NOW + STARTS_IN);

    w.settle(&[]).unwrap();
    assert_eq!(w.game_state().status, GameStatus::Cancelled);
    assert_eq!(w.balance(&w.vault), 2 * ENTRY_FEE);
    assert_eq!(w.balance(&w.treasury), 0);

    w.refund(&alice).unwrap();
    w.refund(&bob).unwrap();
    assert_eq!(w.balance(&w.vault), 0);
    assert!(w.refund(&alice).is_err());
}

#[test]
fn create_game_checks_its_arguments() {
    let mut w = World::new();
    let host = w.host.insecure_clone();
    let create = |w: &mut World, id: u64, entry_fee: u64, start_time: i64, refund_delay: i64| {
        let game = Pubkey::find_program_address(
            &[GAME_SEED, host.pubkey().as_ref(), &id.to_le_bytes()],
            &fuzzy::id(),
        )
        .0;
        let vault = Pubkey::find_program_address(&[VAULT_SEED, game.as_ref()], &fuzzy::id()).0;
        w.send(
            Instruction::new_with_bytes(
                fuzzy::id(),
                &fuzzy::instruction::CreateGame { game_id: id, entry_fee, start_time, refund_delay }.data(),
                fuzzy::accounts::CreateGame {
                    host: host.pubkey(),
                    game,
                    vault,
                    treasury: w.treasury,
                    system_program: system_program::ID,
                }
                .to_account_metas(None),
            ),
            &host,
        )
    };

    assert_fails_with(create(&mut w, 100, ENTRY_FEE, NOW, 0), &code(ErrorCode::StartTimeInPast));
    assert_fails_with(create(&mut w, 101, 1_000, NOW + 60, 0), &code(ErrorCode::EntryFeeTooLow));
    assert_fails_with(create(&mut w, 102, ENTRY_FEE, NOW + 60, -1), &code(ErrorCode::InvalidRefundDelay));
    // The same id twice: the game PDA already exists.
    assert!(create(&mut w, GAME_ID, ENTRY_FEE, NOW + 60, 0).is_err());
    create(&mut w, 103, ENTRY_FEE, NOW + 60, 0).unwrap();
}

// Keeps the ticket layout honest: what `join` writes is what `settle` reads.
#[test]
fn ticket_records_game_and_wallet() {
    let mut w = World::new();
    let alice = w.player();
    w.join(&alice).unwrap();
    let account = w.svm.get_account(&w.ticket(&alice.pubkey())).unwrap();
    let ticket = Player::try_deserialize(&mut account.data.as_slice()).unwrap();
    assert_eq!(ticket.game, w.game);
    assert_eq!(ticket.wallet, alice.pubkey());
}
