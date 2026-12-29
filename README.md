# Crash-proof database

A replicated key-value database built on the Raft consensus algorithm, running
as a simulation in the browser.

**Status:** Milestone 1 of 5. Servers elect a leader and replace it when it
crashes. They don't store any data yet.

## Run it

```sh
npm install
npm run dev    # open the page
npm test       # run the tests
npm run build  # type-check and build into dist/
```

## Where to start reading

1. `src/raft/node.ts`: `step()`, the one entry point to the Raft logic
2. `src/raft/election.ts`: how a server asks for votes, votes and wins
3. `src/sim/cluster.ts`: runs five servers on simulated time
4. `tests/election.test.ts`: the rules, written as examples
