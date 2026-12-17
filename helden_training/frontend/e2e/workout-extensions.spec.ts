import { test, expect } from "@playwright/test";
test("Muskelrollen, Progression und Kalender", async ({
  page,
  request,
}, info) => {
  const root = "/api/hassio_ingress/test-token/";
  const headers = { "X-Helden-Request": "1" };
  const name = "Rollen " + info.project.name;
  const profile = await (
    await request.post(root + "api/profiles", { headers, data: { name } })
  ).json();
  await page.addInitScript(
    (id) => localStorage.setItem("helden-profile", String(id)),
    profile.id,
  );
  await page.goto(root);
  await page.getByRole("button", { name: "Übungsbibliothek" }).click();
  await page.getByRole("button", { name: "Übung hinzufügen" }).click();
  await page.getByLabel("Übungsname").fill(name);
  const group = page.getByRole("group", {
    name: "Muskelzuordnung der Übung",
    exact: true,
  });
  for (const muscle of ["Brust", "Trizeps", "Schultern", "Bauch"])
    await group.getByRole("button", { name: muscle, exact: true }).click();
  await expect(
    group.getByRole("button", { name: "Bizeps", exact: true }),
  ).toBeDisabled();
  await page
    .getByRole("combobox", { name: "Primärmuskelgruppe", exact: true })
    .selectOption("Trizeps");
  await page.getByRole("button", { name: "Übung speichern" }).click();
  const card = page.locator(".exercise-card").filter({ hasText: name });
  await expect(card).toContainText("Primär · Trizeps");
  await expect(card).toContainText("Sekundär · Brust, Schultern, Bauch");
  const exercise = (
    await (await request.get(root + "api/exercises")).json()
  ).find((e: { name: string }) => e.name === name);
  const session = await (
    await request.post(root + "api/sessions/direct", {
      headers,
      data: {
        profile_id: profile.id,
        name,
        category: "Push",
        items: [{ exercise_id: exercise.id, sets: 1, reps: 10, weight: 20 }],
      },
    })
  ).json();
  const path = root + "api/sessions/" + session.id;
  await request.put(path + "/items/" + session.items[0].id + "/sets/1", {
    headers,
    data: { weight: 20, reps: 10 },
  });
  await request.post(path + "/finish", { headers });
  await page.reload();
  await page.getByRole("button", { name: "Mein Verlauf", exact: true }).click();
  await expect(page.getByText("Nächstes Training · 22,5 kg")).toBeVisible();
  await expect(
    page.getByRole("row").filter({ hasText: "Trizeps" }).getByRole("cell"),
  ).toHaveText(["Trizeps", "1", "0"]);
  await page.getByRole("button", { name: "Woche anzeigen" }).click();
  await expect(page.locator(".cal-grid button")).toHaveCount(7);
  await page.getByRole("button", { name: "Monat anzeigen" }).click();
  expect(await page.locator(".cal-grid button").count()).toBeGreaterThan(27);
});

test("JSON-Sicherung über Ingress einspielen", async ({
  page,
  request,
}, info) => {
  const root = "/api/hassio_ingress/test-token/";
  const headers = { "X-Helden-Request": "1" };
  const backup = await (await request.get(root + "api/export")).body();
  const extra = "Nach Sicherung " + info.project.name;
  await request.post(root + "api/profiles", { headers, data: { name: extra } });
  await page.goto(root);
  await page.getByRole("button", { name: "Profile", exact: true }).click();
  await expect(page.getByText(extra, { exact: true }).last()).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({
    name: "training.json",
    mimeType: "application/json",
    buffer: backup,
  });
  page.once("dialog", (dialog) => dialog.accept());
  const done = page.waitForResponse((r) => r.url().endsWith("/confirm"));
  await page
    .getByRole("button", { name: "Alle Daten wiederherstellen" })
    .click();
  expect((await done).status()).toBe(200);
  expect(
    (await (await request.get(root + "api/profiles")).json()).some(
      (p: { name: string }) => p.name === extra,
    ),
  ).toBeFalsy();
});
