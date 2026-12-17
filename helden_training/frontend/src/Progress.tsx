import { useState, useEffect } from "react";
import { api } from "./api";
import { SessionSummary } from "./types";
import { muscleGroups } from "./MusclePicker";

type Point = {
  exercise_id: number;
  session_id: number;
  started_at: string;
  name: string;
  peak: number;
  volume: number;
  best_reps: number;
  minimum: number;
  sets_done: number;
  achieved: number;
  primary: string;
  secondary: string[];
};
const kg = (n: number) =>
  n.toLocaleString("de-DE", { maximumFractionDigits: 2 }) + " kg";
const day = (d: Date) => d.toLocaleDateString("de-DE");
function Calendar({ sessions }: { sessions: SessionSummary[] }) {
  const [focus, setFocus] = useState(() => new Date(sessions[0].started_at));
  const [week, setWeek] = useState(false);
  const start = new Date(
    focus.getFullYear(),
    focus.getMonth(),
    week ? focus.getDate() : 1,
    12,
  );
  const offset = (start.getDay() + 6) % 7;
  if (week) start.setDate(start.getDate() - offset);
  const length = week
    ? 7
    : new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  const days = Array.from(
    { length },
    (_, i) =>
      new Date(start.getFullYear(), start.getMonth(), start.getDate() + i, 12),
  );
  function move(delta: number) {
    const next = new Date(start);
    if (week) next.setDate(next.getDate() + 7 * delta);
    else next.setMonth(next.getMonth() + delta);
    setFocus(next);
  }
  const byDate = new Map<string, SessionSummary[]>();
  for (const s of sessions) {
    const key = day(new Date(s.started_at));
    byDate.set(key, [...(byDate.get(key) || []), s]);
  }
  const names = byDate.get(day(focus)) || [];
  return (
    <section className="chart-panel progress-panel">
      <h2>Trainingskalender</h2>
      <div className="cal-head">
        <button
          className="secondary"
          aria-label="Vorheriger Zeitraum"
          onClick={() => move(-1)}
        >
          ‹
        </button>
        <strong>
          {week
            ? day(start) + " – " + day(days[6])
            : start.toLocaleDateString("de-DE", {
                month: "long",
                year: "numeric",
              })}
        </strong>
        <button
          className="secondary"
          aria-label="Nächster Zeitraum"
          onClick={() => move(1)}
        >
          ›
        </button>
      </div>
      <button className="text-button" onClick={() => setWeek(!week)}>
        {week ? "Monat anzeigen" : "Woche anzeigen"}
      </button>
      <div className="cal-grid">
        {["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((d) => (
          <small key={d}>{d}</small>
        ))}
        {days.map((d, i) => {
          const count = byDate.get(day(d))?.length || 0;
          return (
            <button
              key={day(d)}
              style={
                i === 0 ? { gridColumnStart: week ? 1 : offset + 1 } : undefined
              }
              aria-pressed={day(focus) === day(d)}
              aria-label={day(d) + ", Trainings " + count}
              className={count ? "trained" : ""}
              onClick={() => setFocus(d)}
            >
              {d.getDate()}
              {count > 0 ? " •" : ""}
            </button>
          );
        })}
      </div>
      <strong>{day(focus)}</strong>
      {names.length ? (
        names.map((s) => (
          <div key={s.id}>
            {s.plan_name} · {s.logged_sets} Sätze · {kg(s.volume)}
          </div>
        ))
      ) : (
        <p>Kein Training</p>
      )}
    </section>
  );
}
export function Progress({
  profile,
  sessions,
}: {
  profile: number;
  sessions: SessionSummary[];
}) {
  const [points, setPoints] = useState<Point[]>([]);
  const [error, setError] = useState("");
  const [choice, setChoice] = useState(0);
  const [volume, setVolume] = useState(false);

  useEffect(() => {
    const ctrl = new AbortController();
    setError("");
    api<Point[]>(
      "profiles/" + profile + "/progress",
      "GET",
      undefined,
      ctrl.signal,
    )
      .then(setPoints)
      .catch((e) => {
        if (!ctrl.signal.aborted) setError(e.message);
      });
    return () => ctrl.abort();
  }, [profile, sessions]);
  const exercises = new Map(points.map((p) => [p.exercise_id, p.name]));
  const selected = exercises.has(choice) ? choice : points.at(-1)?.exercise_id;
  const rows = points.filter((p) => p.exercise_id === selected);
  const history = new Map<number, Point>();
  for (const p of rows) {
    const old = history.get(p.session_id);
    history.set(
      p.session_id,
      old
        ? {
            ...p,
            peak: Math.max(old.peak, p.peak),
            minimum: Math.min(old.minimum, p.minimum),
            volume: p.volume + old.volume,
            achieved: 0,
          }
        : p,
    );
  }
  const entries = [...history.values()];
  const latest = entries.at(-1);
  const metric = (p: Point) => (volume ? p.volume : p.peak);
  const max = entries.reduce((n, p) => Math.max(n, metric(p)), 0);
  const increase =
    latest &&
    latest.achieved &&
    latest.minimum === latest.peak &&
    latest.peak > 0 &&
    latest.peak <= 1997.5;
  const muscles = muscleGroups
    .map((name) => ({
      name,
      main: points.reduce(
        (n, p) => n + (p.primary === name ? p.sets_done : 0),
        0,
      ),
      other: points.reduce(
        (n, p) => n + (p.secondary.includes(name) ? p.sets_done : 0),
        0,
      ),
    }))
    .filter((m) => m.main + m.other)
    .sort((a, b) => b.main - a.main || b.other - a.other);
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {latest && (
        <section className="chart-panel progress-panel">
          <h2>Persönliche Rekorde</h2>
          <label>
            Übung im Verlauf
            <select
              value={selected}
              onChange={(e) => setChoice(+e.target.value)}
            >
              {Array.from(exercises, ([id, name]) => (
                <option value={id} key={id}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <p>
            <strong>{kg(rows.reduce((n, p) => Math.max(n, p.peak), 0))}</strong>{" "}
            Höchstgewicht ·{" "}
            <strong>
              {rows.reduce((n, p) => Math.max(n, p.best_reps), 0)}
            </strong>{" "}
            Wiederholungen im besten Satz ·{" "}
            <strong>
              {kg(entries.reduce((n, p) => Math.max(n, p.volume), 0))}
            </strong>{" "}
            größtes Volumen pro Training
          </p>
          <label>
            Entwicklung
            <select
              value={volume ? "volume" : "peak"}
              onChange={(e) => setVolume(e.target.value === "volume")}
            >
              <option value="peak">Höchstgewicht</option>
              <option value="volume">Trainingsvolumen</option>
            </select>
          </label>
          <div className="trend">
            {entries.slice(-12).map((p) => (
              <div key={p.session_id}>
                <small>{day(new Date(p.started_at))}</small>
                <meter min={0} max={max || 1} value={metric(p)} />
                <strong>{kg(metric(p))}</strong>
              </div>
            ))}
          </div>
          <div className="notice">
            <strong>
              Nächstes Training ·{" "}
              {kg(increase ? latest.peak + 2.5 : latest.minimum)}
            </strong>
            <br />
            {increase
              ? "Alle Satz- und Wiederholungsziele mit gleichem Gewicht erreicht. Vorschlag +2,5 kg, sofern die Technik stabil bleibt."
              : "Orientiere dich am niedrigsten Gewicht der letzten Einheit. Keine automatische Steigerung."}{" "}
            Dein Plan bleibt unverändert.
          </div>
        </section>
      )}
      <Calendar sessions={sessions} />
      <section className="chart-panel progress-panel">
        <h2>Muskelbelastung</h2>
        <p>
          Gespeicherte Sätze aller abgeschlossenen Trainings. Jeder Satz zählt
          für jede beteiligte Gruppe einmal.
        </p>
        {muscles.length > 0 && (
          <table>
            <thead>
              <tr>
                <th>Muskelgruppe</th>
                <th>Primär</th>
                <th>Sekundär</th>
              </tr>
            </thead>
            <tbody>
              {muscles.map((m) => (
                <tr key={m.name}>
                  <td>{m.name}</td>
                  <td>{m.main}</td>
                  <td>{m.other}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <small>
          Ohne Rollenzuordnung ·{" "}
          {points.reduce((n, p) => n + (!p.primary ? p.sets_done : 0), 0)} Sätze
        </small>
      </section>
    </>
  );
}
