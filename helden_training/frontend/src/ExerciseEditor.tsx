import { useState } from "react";
import { Video } from "lucide-react";
import { api, upload } from "./api";
import { Modal } from "./Modal";
import { LocalMediaPicker } from "./LocalMediaPicker";
import { Exercise, categories } from "./types";
import { MusclePicker, muscleGroups } from "./MusclePicker";
export function ExerciseEditor({
  exercise,
  onClose,
  onSaved,
}: {
  exercise: Exercise | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [value, setValue] = useState({
    name: exercise?.name || "",
    categories: exercise?.categories || ["Ganzer Körper"],
    equipment: exercise?.equipment || "",
    muscles: exercise?.muscles || "",
    primary_muscle: exercise?.primary_muscle || "",
    secondary_muscles: exercise?.secondary_muscles || [],
    assignment_groups: exercise?.assignment_groups || [],
    notes: exercise?.notes || "",
    start_seconds: exercise?.start_seconds || 0,
    end_seconds: exercise?.end_seconds ?? null,
    onedrive_url: exercise?.onedrive_url || "",
    media_path: exercise?.media_path || "",
  });
  const [file, setFile] = useState<File | null>(null);
  const [mediaPicker, setMediaPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState(0);
  const [uploadStatus, setUploadStatus] = useState("");
  const [savedId, setSavedId] = useState(exercise?.id || 0);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (value.onedrive_url.trim()) {
        let valid = false;
        try {
          const link = new URL(value.onedrive_url.trim());
          valid =
            link.protocol === "https:" &&
            ["1drv.ms", "onedrive.live.com"].includes(link.hostname) &&
            !link.username &&
            !link.password &&
            !link.port;
        } catch {
          /* invalid URL */
        }
        if (!valid)
          throw new Error(
            "Bitte einen HTTPS-Freigabelink von 1drv.ms oder onedrive.live.com einfügen.",
          );
      }
      if (
        file &&
        !value.onedrive_url.trim() &&
        !value.media_path &&
        file.size > 512 * 1024 * 1024
      )
        throw new Error("Das Video darf höchstens 512 MB groß sein.");
      const result = await api<Exercise>(
        savedId ? `exercises/${savedId}` : "exercises",
        savedId ? "PUT" : "POST",
        value,
      );
      setSavedId(result.id);
      if (file && !value.onedrive_url.trim() && !value.media_path)
        await upload(result.id, file, setProgress, setUploadStatus);
      await onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal
      title={exercise ? "Übung bearbeiten" : "Neue Übung"}
      busy={busy}
      onClose={onClose}
    >
      <form onSubmit={save}>
        {error && (
          <p className="error" role="alert">
            {error}
            {savedId > 0 &&
              " Die Übung ist gespeichert. Du kannst den Upload erneut versuchen."}
          </p>
        )}
        <label>
          Übungsname
          <input
            required
            maxLength={120}
            value={value.name}
            onChange={(e) => setValue({ ...value, name: e.target.value })}
            placeholder="z. B. Kniebeugen mit Kurzhanteln"
          />
        </label>
        <fieldset>
          <legend>Trainingskategorien</legend>
          <div className="checkboxes">
            {categories.map((c) => (
              <label key={c}>
                <input
                  type="checkbox"
                  checked={value.categories.includes(c)}
                  onChange={(e) =>
                    setValue({
                      ...value,
                      categories: e.target.checked
                        ? [...value.categories, c]
                        : value.categories.filter((x) => x !== c),
                    })
                  }
                />
                {c}
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend>STS-/SAM-Zuordnung</legend>
          <p className="muted">
            Optional: eine, beide oder keine Gruppe auswählen. Unabhängig von
            Trainingskategorie und Profil.
          </p>
          <div className="checkboxes">
            {(["STS", "SAM"] as const).map((group) => (
              <label key={group}>
                <input
                  type="checkbox"
                  checked={value.assignment_groups.includes(group)}
                  onChange={(e) =>
                    setValue({
                      ...value,
                      assignment_groups: e.target.checked
                        ? [...value.assignment_groups, group]
                        : value.assignment_groups.filter((g) => g !== group),
                    })
                  }
                />
                {group}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="form-grid">
          <label>
            Geräte
            <input
              maxLength={200}
              value={value.equipment}
              onChange={(e) =>
                setValue({ ...value, equipment: e.target.value })
              }
              placeholder="z. B. Kurzhanteln"
            />
          </label>
        </div>
        <p>
          Die erste Auswahl ist primär (dunkelgrün). Wähle bis zu drei weitere
          Muskelgruppen aus. Entfernst du die Primärgruppe, rückt die nächste
          nach.
        </p>
        {!value.primary_muscle && value.muscles && (
          <p className="notice">
            Bisherige Zuordnung ohne Rollen: {value.muscles}. Eine neue Auswahl
            ersetzt sie beim Speichern.
          </p>
        )}
        <label>
          Primärmuskelgruppe
          <select
            value={value.primary_muscle}
            onChange={(e) => {
              const primary = e.target.value;
              const secondary = value.secondary_muscles.map((g) =>
                g === primary ? value.primary_muscle : g,
              );
              setValue({
                ...value,
                primary_muscle: primary,
                secondary_muscles: primary ? secondary : [],
                muscles: primary ? [primary, ...secondary].join(", ") : "",
              });
            }}
          >
            <option value="">Keine Zuordnung</option>
            {muscleGroups.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
        </label>
        <p aria-live="polite">
          Sekundär ({value.secondary_muscles.length}/3) ·{" "}
          {value.secondary_muscles.join(", ") || "Keine"}
        </p>
        <MusclePicker
          roles
          label="Muskelzuordnung der Übung"
          value={
            value.primary_muscle
              ? [value.primary_muscle, ...value.secondary_muscles]
              : []
          }
          onChange={(groups) => {
            if (groups.length > 4) {
              setError(
                "Maximal drei Sekundärmuskelgruppen. Entferne zuerst eine Auswahl.",
              );
              return;
            }
            setError("");
            setValue({
              ...value,
              primary_muscle: groups[0] || "",
              secondary_muscles: groups.slice(1),
              muscles: groups.join(", "),
            });
          }}
        />
        <label>
          Lokales Video auf Home Assistant
          <input
            value={value.media_path}
            readOnly
            placeholder="Noch kein lokales Video ausgewählt"
          />
        </label>
        <div className="media-source-actions">
          <button
            type="button"
            className="secondary"
            onClick={() => setMediaPicker(!mediaPicker)}
          >
            Lokales Video auswählen
          </button>
          {value.media_path && (
            <button
              type="button"
              className="text-button"
              onClick={() => setValue({ ...value, media_path: "" })}
            >
              Zuordnung entfernen
            </button>
          )}
        </div>
        {mediaPicker && (
          <LocalMediaPicker
            onClose={() => setMediaPicker(false)}
            onChoose={(path) => {
              setValue({ ...value, media_path: path });
              setMediaPicker(false);
            }}
          />
        )}
        {value.media_path && (
          <p className="notice">
            Lokales Video aktiv: Die Datei wird direkt aus dem Medienordner
            abgespielt. Kein Upload und keine Kopie nötig.
          </p>
        )}
        <label>
          OneDrive-Freigabelink (optional)
          <input
            type="url"
            maxLength={4096}
            value={value.onedrive_url}
            onChange={(e) =>
              setValue({ ...value, onedrive_url: e.target.value })
            }
            placeholder="https://1drv.ms/v/…"
          />
        </label>
        <p className="muted">
          Video in OneDrive speichern und über „Teilen → Link kopieren“
          verknüpfen. Der Link öffnet einen neuen Tab; ein Upload ist dafür
          nicht nötig. Zugriffsrechte legst du in OneDrive fest.
        </p>
        {value.onedrive_url.trim() && (
          <p className="notice">
            OneDrive-Link aktiv: Es wird keine ausgewählte Videodatei
            hochgeladen. Ein bereits gespeichertes Video bleibt erhalten.
          </p>
        )}
        <label className="upload-zone">
          <Video size={25} />
          <strong>
            {file?.name ||
              (exercise?.has_uploaded_video
                ? "Video ersetzen (optional)"
                : "Eigenes Video hinzufügen (optional)")}
          </strong>
          <span>MP4 oder MOV (iPhone) · maximal 512 MB</span>
          <input
            type="file"
            disabled={!!value.onedrive_url.trim() || !!value.media_path}
            accept="video/mp4,video/quicktime,video/x-quicktime,.mp4,.mov"
            onChange={(e) => setFile(e.target.files?.[0] || null)}
          />
        </label>
        <p className="muted">
          Start- und Endzeiten gelten für interne Videos, nicht für den
          OneDrive-Player. MOV-Dateien werden unverändert gespeichert. Die
          Wiedergabe von HEVC/ProRes hängt vom Gerät und Browser ab.
        </p>
        <div className="form-grid">
          <label>
            Video-Start (Sekunden)
            <input
              type="number"
              min="0"
              max="86400"
              step="0.1"
              value={value.start_seconds}
              onChange={(e) =>
                setValue({ ...value, start_seconds: +e.target.value })
              }
            />
          </label>
          <label>
            Video-Ende (optional)
            <input
              type="number"
              min="0.1"
              max="86400"
              step="0.1"
              value={value.end_seconds ?? ""}
              onChange={(e) =>
                setValue({
                  ...value,
                  end_seconds: e.target.value ? +e.target.value : null,
                })
              }
            />
          </label>
        </div>
        <label>
          Ausführung und Hinweise
          <textarea
            maxLength={2000}
            rows={3}
            value={value.notes}
            onChange={(e) => setValue({ ...value, notes: e.target.value })}
          />
        </label>
        {busy && file && !value.onedrive_url.trim() && !value.media_path && (
          <div role="status">
            <p>Video-Upload: {progress.toLocaleString("de-DE")} % bestätigt</p>
            <p>{uploadStatus}</p>
          </div>
        )}
        <div className="form-actions">
          <button
            type="button"
            disabled={busy}
            className="secondary"
            onClick={onClose}
          >
            Abbrechen
          </button>
          <button
            disabled={busy || !value.categories.length}
            className="primary"
          >
            {busy ? "Wird gespeichert …" : "Übung speichern"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
