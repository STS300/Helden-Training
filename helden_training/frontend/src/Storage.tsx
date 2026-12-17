import { useState, useEffect } from "react";
import { api, url } from "./api";
type Space = { count: number; bytes: number };
export function Storage() {
  const [space, setSpace] = useState<Space>();
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  useEffect(() => {
    api<Space>("storage")
      .then(setSpace)
      .catch((e) => setStatus(e.message));
  }, []);
  async function restore() {
    if (
      !file ||
      !confirm(
        "Alle Profile, Übungen, Pläne und Trainings durch diese Sicherung ersetzen? Auch aktive Trainings und laufende Uploads werden ersetzt. Schließe andere Tabs und sichere vorher den aktuellen Stand.",
      )
    )
      return;
    setBusy(true);
    try {
      const { id } = await api<{ id: string }>("restore", "POST");
      for (let offset = 0; offset < file.size; offset += 262144) {
        setStatus(
          "Sicherung übertragen · " +
            Math.floor((offset / file.size) * 100) +
            " %",
        );
        const response = await fetch(
          url("api/restore/" + id + "?offset=" + offset),
          {
            method: "POST",
            headers: { "X-Helden-Request": "1" },
            body: await file.slice(offset, offset + 262144).arrayBuffer(),
          },
        );
        if (!response.ok)
          throw Error(
            "Übertragung fehlgeschlagen. Speicherplatz prüfen und erneut versuchen.",
          );
      }
      setStatus("Sicherung prüfen und wiederherstellen …");
      await api("restore/" + id + "/confirm", "POST");
      for (const key of Object.keys(localStorage))
        if (key.startsWith("helden-rest-") || key === "helden-profile")
          localStorage.removeItem(key);
      location.reload();
    } catch (e) {
      setStatus((e as Error).message);
      setBusy(false);
    }
  }
  async function clean() {
    if (
      !confirm(
        "Alle nicht mehr verwendeten Video-Uploads dauerhaft löschen? Alte JSON-Sicherungen können diese Dateien noch benötigen.",
      )
    )
      return;
    setBusy(true);
    try {
      setSpace(await api<Space>("storage", "DELETE"));
      setStatus("Ungenutzte Uploads gelöscht.");
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="chart-panel progress-panel">
      <h2>Sicherung und Speicher</h2>
      <p>
        ZIP enthält alle Profile und die verwendeten Video-Uploads. JSON enthält
        nur Daten. Sichere den Medienordner separat. OneDrive-Links bleiben
        Verweise.
      </p>
      <a className="secondary export" href={url("api/backup")} download>
        ZIP mit Uploads herunterladen
      </a>
      <label>
        Eigene Sicherung auswählen
        <input
          type="file"
          accept=".zip,.json"
          disabled={busy}
          onChange={(e) => setFile(e.target.files?.[0])}
        />
      </label>
      <button
        className="secondary"
        disabled={!file?.size || busy}
        onClick={restore}
      >
        Alle Daten wiederherstellen
      </button>
      {space && (
        <>
          <p>
            {space.count} ungenutzte Uploads ·{" "}
            {(space.bytes / 1048576).toLocaleString("de-DE", {
              maximumFractionDigits: 1,
            })}{" "}
            MB. Videos in Übungen und Trainings bleiben erhalten.
          </p>
          <button
            className="secondary"
            disabled={!space.count || busy}
            onClick={clean}
          >
            Ungenutzte Uploads löschen
          </button>
        </>
      )}
      <div role="status">{status}</div>
    </section>
  );
}
