import { useState } from "react";
import { ArrowDown, ArrowUp, X, Plus } from "lucide-react";
import { api } from "./api";
import { Modal } from "./Modal";
import { NumberField } from "./NumberField";
import { Exercise, Plan, PlanItem, categories } from "./types";
import { MusclePicker, muscleGroups, parseMuscles } from "./MusclePicker";
import { categoryMuscles } from "./categoryMuscles";
import {
  AssignmentFilter,
  matchesAssignment,
  type Assignment,
} from "./AssignmentFilter";
export function PlanEditor({
  plan,
  exercises,
  onClose,
  onSaved,
}: {
  plan: Plan | null;
  exercises: Exercise[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(plan?.name || "");
  const [category, setCategory] = useState(plan?.category || categories[0]);
  const [items, setItems] = useState<PlanItem[]>(plan?.items || []);
  const [choice, setChoice] = useState(0);
  const [assignment, setAssignment] = useState<Assignment>(
    plan?.assignment_filter || "all",
  );
  const [targetMuscles, setTargetMuscles] = useState<string[]>(
    plan?.target_muscles ?? categoryMuscles[plan?.category || categories[0]],
  );
  const [musclesCustomized, setMusclesCustomized] = useState(
    () =>
      plan?.target_muscles != null &&
      JSON.stringify([...plan.target_muscles].sort()) !==
        JSON.stringify([...categoryMuscles[plan.category]].sort()),
  );
  const matchingExercises = exercises.filter(
    (e) =>
      matchesAssignment(e, assignment) &&
      (!targetMuscles.length ||
        muscleGroups.every((m) => targetMuscles.includes(m)) ||
        parseMuscles(e.muscles).some((m) => targetMuscles.includes(m))),
  );

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  function update(index: number, key: keyof PlanItem, value: number) {
    setItems(
      items.map((item, n) => (n === index ? { ...item, [key]: value } : item)),
    );
  }
  function move(index: number, offset: number) {
    const next = [...items];
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setItems(next);
  }
  return (
    <Modal
      title={plan?.id ? "Trainingsplan bearbeiten" : "Trainingsplan erstellen"}
      busy={busy}
      onClose={onClose}
    >
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await api(
              plan?.id ? `plans/${plan.id}` : "plans",
              plan?.id ? "PUT" : "POST",
              {
                name,
                category,
                items,
                target_muscles: targetMuscles,
                assignment_filter: assignment,
              },
            );
            await onSaved();
            onClose();
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <label>
          Name des Plans
          <input
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="z. B. Mein Ganzkörpertraining"
          />
        </label>
        <label>
          Kategorie
          <select
            value={category}
            onChange={(e) => {
              const next = e.target.value;
              if (
                musclesCustomized &&
                !confirm(
                  "Kategorie wechseln und die angepasste Muskelauswahl durch die Vorlage ersetzen? Bereits hinzugefügte Übungen bleiben erhalten.",
                )
              )
                return;
              setCategory(next);
              setTargetMuscles([...categoryMuscles[next]]);
              setMusclesCustomized(false);
              setChoice(0);
            }}
          >
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <AssignmentFilter
          value={assignment}
          onChange={(value) => {
            setAssignment(value);
            setChoice(0);
          }}
        />
        <MusclePicker
          label="Übungen nach Muskelgruppen auswählen"
          value={targetMuscles}
          onChange={(groups) => {
            setTargetMuscles(groups);
            setMusclesCustomized(true);
            setChoice(0);
          }}
        />
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setTargetMuscles([...categoryMuscles[category]]);
            setMusclesCustomized(false);
            setChoice(0);
          }}
        >
          Kategorieauswahl wiederherstellen
        </button>
        <p className="notice">
          {matchingExercises.length} passende Übungen. Bei Mehrfachauswahl
          genügt eine übereinstimmende Muskelgruppe. Bereits hinzugefügte
          Übungen bleiben im Plan. Die Zuordnung bearbeitest du in der
          Übungsbibliothek.
        </p>
        {!matchingExercises.length && (
          <p role="status">
            Keine passende Übung. Prüfe den STS-/SAM-Filter oder weise Übungen
            in der Bibliothek die gewählten Muskelgruppen zu oder ändere die
            Auswahl.
          </p>
        )}
        <div className="plan-builder">
          {items.map((item, index) => (
            <div className="builder-item" key={index}>
              <div className="builder-heading">
                <strong>
                  {index + 1}.{" "}
                  {exercises.find((e) => e.id === item.exercise_id)?.name ||
                    `${item.exercise_name} (archiviert)`}
                </strong>
                <div>
                  <button
                    type="button"
                    className="icon"
                    aria-label="Nach oben"
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon"
                    aria-label="Nach unten"
                    disabled={index === items.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown size={15} />
                  </button>
                  <button
                    type="button"
                    className="icon"
                    aria-label="Übung entfernen"
                    onClick={() =>
                      setItems(items.filter((_, n) => n !== index))
                    }
                  >
                    <X size={15} />
                  </button>
                </div>
              </div>
              <div className="form-grid four">
                {(
                  [
                    { key: "sets", label: "Sätze", min: 1, max: 20 },
                    { key: "reps", label: "Wdh.", min: 1, max: 200 },
                    { key: "weight", label: "Gewicht (kg)", min: 0, max: 2000 },
                    {
                      key: "rest_seconds",
                      label: "Pause (Sek.)",
                      min: 0,
                      max: 1800,
                    },
                  ] as const
                ).map((f) => (
                  <label key={f.key}>
                    {f.label}
                    <NumberField
                      value={item[f.key]}
                      min={f.min}
                      max={f.max}
                      integer={f.key !== "weight"}
                      onChange={(value) => update(index, f.key, value)}
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="add-exercise">
          <select
            aria-label="Übung hinzufügen"
            value={choice}
            onChange={(e) => setChoice(+e.target.value)}
          >
            <option value="0">Übung aus Bibliothek wählen …</option>
            {matchingExercises.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name} · {e.categories.join(", ")}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="secondary"
            disabled={!choice}
            onClick={() => {
              setItems([
                ...items,
                {
                  exercise_id: choice,
                  sets: 3,
                  reps: 10,
                  weight: 0,
                  rest_seconds: 90,
                },
              ]);
              setChoice(0);
            }}
          >
            <Plus size={18} />
          </button>
        </div>
        {!exercises.length && (
          <p className="notice">
            Lege zuerst eine Übung in deiner Bibliothek an.
          </p>
        )}
        <div className="form-actions">
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={onClose}
          >
            Abbrechen
          </button>
          <button
            className="primary"
            disabled={
              busy ||
              !items.length ||
              items.some((i) => !exercises.some((e) => e.id === i.exercise_id))
            }
          >
            {busy ? "Wird gespeichert …" : "Plan speichern"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
