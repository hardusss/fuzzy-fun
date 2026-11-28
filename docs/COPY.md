# Screen copy

Every text the app shows, grouped by screen. Screen numbers match `docs/design/screens/`.
The same strings live in `app/src/lib/copy.ts`; change them there when the wording changes.

`{name}` marks a value that is filled in at runtime.

## App

| Key | Text |
| --- | --- |
| `app.name` | fuzzy.fun |
| `app.tagline` | Live quiz. Real pot. |

## Tab bar

| Key | Text |
| --- | --- |
| `tabs.play` | Play |
| `tabs.top` | Top |
| `tabs.profile` | Profile |

## 01 Welcome

| Key | Text |
| --- | --- |
| `welcome.title` | Live quiz. Real pot. |
| `welcome.step1` | Join the pot with a little SOL |
| `welcome.step2` | 10 questions, 10 seconds each. Miss one and you are out |
| `welcome.step3` | Everyone left at the end splits the pot |
| `welcome.signIn` | Continue with X |
| `welcome.walletNote` | No wallet needed yet. You connect one when you join a game. |
| `welcome.guest` | Play as guest |

## 02 Home

| Key | Text |
| --- | --- |
| `home.nextGame` | Next game |
| `home.inThePot` | in the pot |
| `home.players` | {count} players |
| `home.join` | Join for {entry} SOL |
| `home.leaveNote` | Leave any time before the start |

## 03 Home, no game

| Key | Text |
| --- | --- |
| `homeEmpty.title` | No game right now |
| `homeEmpty.body` | The next one will show up here. Turn on a reminder and Fuzzy will ping you 5 minutes before it starts. |
| `homeEmpty.remind` | Remind me |
| `homeEmpty.reminderOn` | Reminder is on |

## 04 Join: connect wallet

| Key | Text |
| --- | --- |
| `connect.title` | Connect a wallet to join |
| `connect.body` | Entry is {entry} SOL and goes into the pot. You can leave and get it back any time before the start. |
| `connect.connect` | Connect wallet |
| `connect.notNow` | Not now |
| `connect.confirmInWallet` | Confirm in your wallet |
| `connect.joining` | Joining the game |

## 05 You are in

| Key | Text |
| --- | --- |
| `joined.badge` | You are in |
| `joined.startsIn` | Starts in |
| `joined.joinedFeed` | {handle} joined |
| `joined.tip` | Keep the app open. Leaving during a question counts as a miss. |
| `joined.leave` | Leave and get {entry} SOL back |
| `joined.leftToast` | You left. {entry} SOL is back in your wallet. |

## 06 Get ready

| Key | Text |
| --- | --- |
| `getReady.title` | Get ready |
| `getReady.sub` | {total} questions, {seconds} seconds each |
| `getReady.soundHint` | Turn the sound on. Fuzzy reads the questions. |

## 07-08 Question

| Key | Text |
| --- | --- |
| `question.counter` | Question {n} / {total} |
| `question.left` | {count} left |
| `question.lockedIn` | locked in |
| `question.pot` | Pot {pot} SOL |

## 09 Reveal

| Key | Text |
| --- | --- |
| `reveal.correct` | correct |
| `reveal.yourPick` | your pick |
| `reveal.stillIn` | Correct. You are still in. |
| `reveal.wentOut` | {out} players went out. {left} left. |
| `reveal.nextIn` | Next question in {seconds} |

## 10 You are out

| Key | Text |
| --- | --- |
| `out.title` | You are out |
| `out.wrongOn` | Wrong answer on question {n} of {total} |
| `out.tooSlow` | Time ran out on question {n} of {total} |
| `out.leftApp` | You left the app during question {n} |
| `out.answerWas` | The answer was |
| `out.fuzzySays` | Fuzzy says |
| `out.outlasted` | You outlasted {percent}% of players |
| `out.watch` | Watch the rest |
| `out.home` | Back to home |

## 11 Winner

| Key | Text |
| --- | --- |
| `winner.title` | You won |
| `winner.split` | {winners} winners split {pot} SOL |
| `winner.paidTo` | Paid to |
| `winner.transaction` | Transaction |
| `winner.view` | View |
| `winner.share` | Share on X |
| `winner.done` | Done |
| `winner.shareText` | I just won {amount} SOL in a live quiz on fuzzy.fun. {winners} of {players} players made it to the end. |

## 12 Game over

| Key | Text |
| --- | --- |
| `results.title` | Game over |
| `results.split` | {winners} winners split {pot} SOL |
| `results.more` | and {count} more |
| `results.nextGame` | Next game |
| `results.remind` | Remind me |
| `results.home` | Back to home |
| `results.noWinners` | Nobody made it to the end. Everyone gets their entry back. |
| `results.claim` | Get {entry} SOL back |
| `results.claimed` | Your entry is back in your wallet |
| `results.unclaimed` | You have {entry} SOL to take back from a cancelled game. |

## 13 Top players

| Key | Text |
| --- | --- |
| `top.title` | Top players |
| `top.week` | This week |
| `top.allTime` | All time |
| `top.player` | Player |
| `top.wins` | Wins |
| `top.won` | Won |
| `top.you` | You |
| `top.empty` | No games played yet. Be the first on the board. |

## 14 Profile

| Key | Text |
| --- | --- |
| `profile.title` | Profile |
| `profile.signedInWithX` | Signed in with X |
| `profile.guest` | Guest |
| `profile.wallet` | Wallet |
| `profile.noWallet` | No wallet connected |
| `profile.connect` | Connect |
| `profile.disconnect` | Disconnect |
| `profile.games` | Games |
| `profile.wins` | Wins |
| `profile.won` | Won |
| `profile.bestRun` | Best run |
| `profile.bestRunValue` | {n} of {total} |
| `profile.sound` | Sound |
| `profile.reminders` | Game reminders |
| `profile.signOut` | Sign out |

## Errors

| Key | Text |
| --- | --- |
| `errors.walletRejected` | You cancelled the request in your wallet. Nothing was sent. |
| `errors.notEnoughSol` | Not enough SOL. You need {entry} SOL for the entry and a little for the network fee. |
| `errors.noWalletApp` | No wallet app found on this phone. Install one and try again. |
| `errors.gameStarted` | This game has already started. Join the next one. |
| `errors.txFailed` | The transaction did not go through. Your SOL is still in your wallet. Try again. |
| `errors.offline` | No connection. Check the internet and try again. |
| `errors.sessionEnded` | Your session ended. Sign in again to continue. |
| `errors.signInFailed` | Sign-in with X did not finish. Try again or play as guest. |
| `errors.generic` | Something went wrong on our side. Try again in a moment. |

## Notifications

| Key | Text |
| --- | --- |
| `notifications.newTitle` | New game is open |
| `notifications.newBody` | Entry {entry} SOL. Starts in {minutes} min. |
| `notifications.nowTitle` | Starts in 1 minute |
| `notifications.nowBody` | Open fuzzy.fun now. The pot is {pot} SOL. |
| `notifications.joinedTitle` | {pot} SOL in the pot · {count} players |
| `notifications.joinedOne` | @{handle} joined |
| `notifications.joinedMany` | @{handle} and {more} more joined |
| `notifications.refundTitle` | Nobody won this one |
| `notifications.refundSent` | Your {entry} SOL is back in your wallet. |
| `notifications.refundClaim` | Open fuzzy.fun to take your {entry} SOL back. |
| `notifications.soonTitle` | Game starts in 5 minutes |
| `notifications.soonBody` | The pot is {pot} SOL. {count} players are in. |
| `notifications.wonTitle` | You won {amount} SOL |
| `notifications.wonBody` | It is already in your wallet. |

## Host voice lines (for text-to-speech)

| Key | Text |
| --- | --- |
| `host.intro` | Welcome to fuzzy dot fun. Ten questions, ten seconds each. One wrong answer and you are out. Let's play. |
| `host.question` | Question {n}. |
| `host.reveal` | The answer is {answer}. |
| `host.wentOut` | {out} players are out. {left} still standing. |
| `host.lastQuestion` | Last question. This one decides the pot. |
| `host.winners` | That's the game. {winners} winners split {pot} SOL. Paying out now. |
| `host.noWinners` | Nobody made it. Everyone gets their entry back. |
| `host.outPrivate` | Tough one. Read up on {topic} and come back tomorrow. |
