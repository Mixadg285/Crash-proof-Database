// A plain page for watching elections. Milestone 4 replaces it with the real demo.

import { useEffect, useState } from "react";
import { Cluster, type ClusterEvent } from "../sim/cluster";

// Elections take a fraction of a second, so the page runs in slow motion.
const SLOW_MOTION = 1 / 10;
// A browser tab in the background gets no frames. Don't race to catch up after.
const MAX_FRAME_MS = 100;

const EVENT_TEXT: Record<ClusterEvent["type"], string> = {
  becameLeader: "became leader",
  crashed: "crashed",
  restarted: "restarted",
};

export function App() {
  const [seed, setSeed] = useState(1);
  const [cluster, setCluster] = useState(() => new Cluster({ seed }));
  const [paused, setPaused] = useState(false);
  // The cluster changes in place, so React has to be told when to draw it again.
  const [, redraw] = useState(0);

  useEffect(() => {
    if (paused) return;
    let previous = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      cluster.runFor(Math.min(now - previous, MAX_FRAME_MS) * SLOW_MOTION);
      previous = now;
      redraw((count) => count + 1);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [cluster, paused]);

  const act = (action: () => void) => {
    action();
    redraw((count) => count + 1);
  };

  const startNewRun = () => {
    setSeed(seed + 1);
    setCluster(new Cluster({ seed: seed + 1 }));
  };

  const leader = cluster.leader();

  return (
    <main>
      <h1>Crash-proof database</h1>
      <p className="intro">
        Five simulated servers choose a leader. Click a server to crash it, and click it again to
        restart it.
      </p>

      <p className="status" role="status">
        {leader
          ? `${leader.id} is the leader of term ${leader.currentTerm}`
          : "No leader right now"}
      </p>

      <div className="servers">
        {cluster.servers.map(({ id, memory, disk }) => (
          <button
            key={id}
            className={`server ${memory?.role ?? "crashed"}`}
            onClick={() => act(() => (memory ? cluster.crash(id) : cluster.restart(id)))}
          >
            <strong>{id}</strong>
            <span>{memory?.role ?? "crashed"}</span>
            <span>term {disk.currentTerm}</span>
          </button>
        ))}
      </div>

      <div className="controls">
        <button disabled={!leader} onClick={() => leader && act(() => cluster.crash(leader.id))}>
          Kill the leader
        </button>
        <button onClick={() => setPaused(!paused)}>{paused ? "Resume" : "Pause"}</button>
        <button onClick={startNewRun}>New run</button>
      </div>

      <h2>What happened</h2>
      <p className="meta">
        Seed {seed}, {(cluster.clock.now / 1000).toFixed(2)} simulated seconds, shown at one tenth
        of real speed
      </p>
      <ol className="history">
        {cluster.history
          .map((event, i) => (
            <li key={i}>
              <span className="time">{(event.time / 1000).toFixed(2)}s</span>
              {event.node} {EVENT_TEXT[event.type]} in term {event.term}
            </li>
          ))
          .slice(-12)
          .reverse()}
      </ol>
    </main>
  );
}
