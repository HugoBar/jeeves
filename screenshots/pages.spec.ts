import { expect, test, type Page } from "@playwright/test";

// Every page, compared with the saved set (see playwright.config.ts). A
// Product's and a Recipe's pages use the first one on their list. Nothing here
// presses a button that saves.

const fixedPages: [name: string, path: string][] = [
  ["planner", "/planner"],
  ["needs-confirmation", "/needs-confirmation"],
  ["stock", "/products"],
  ["new-product", "/products/new"],
  ["recipes", "/recipes"],
  ["new-recipe", "/recipes/new"],
  ["shopping-list", "/shopping-list"],
  ["more", "/more"],
  ["food-categories", "/categories"],
  ["meal-types", "/meal-types"],
  ["meal-templates", "/meal-templates"],
  ["not-found", "/no-such-page"],
];

async function snap(page: Page, name: string) {
  await expect(page).toHaveScreenshot(`${name}.png`, { fullPage: true });
}

// The first row's link on a list page, or null when the list is empty.
async function firstRow(page: Page, path: string): Promise<string | null> {
  await page.goto(path);
  return page.locator("a.list-row").first().getAttribute("href", { timeout: 5_000 }).catch(() => null);
}

for (const [name, path] of fixedPages) {
  test(name, async ({ page }) => {
    await page.goto(path);
    await snap(page, name);
  });
}

test("product", async ({ page }) => {
  const href = await firstRow(page, "/products");
  test.skip(!href, "No Product to show");
  await page.goto(href!);
  await snap(page, "product");
  await page.goto(`${href}/edit`);
  await snap(page, "edit-product");
});

// The Stock action sheet, on Restock, then on Discard past Stock with its warning.
test("stock action sheet", async ({ page }) => {
  const href = await firstRow(page, "/products");
  test.skip(!href, "No Product to show");
  await page.goto(href!);
  await page.getByRole("button", { name: "Restock", exact: true }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await snap(page, "stock-action-restock");
  await sheet.getByRole("button", { name: "Discard", exact: true }).click();
  await sheet.getByRole("textbox").fill("999999");
  await snap(page, "stock-action-discard-warning");
});

test("recipe", async ({ page }) => {
  const href = await firstRow(page, "/recipes");
  test.skip(!href, "No Recipe to show");
  await page.goto(href!);
  await snap(page, "recipe");
  await page.goto(`${href}/edit`);
  await snap(page, "edit-recipe");
});

// The Planner's next week, in its own colors.
test("planner next week", async ({ page }) => {
  await page.goto("/planner");
  await page.getByRole("tab", { name: "Next week" }).click();
  await snap(page, "planner-next-week");
});

// The first Planned Meal's menu, and what each of its items opens. Nothing
// is saved until the sheet or panel is.
for (const week of ["This week", "Next week"]) {
  const prefix = week === "This week" ? "planner" : "planner-next";
  test(`${week} meal menu`, async ({ page }) => {
    await page.goto("/planner");
    await page.getByRole("tab", { name: week }).click();
    const options = page.getByRole("button", { name: "Meal options" }).first();
    test.skip((await options.count()) === 0, "No Planned Meal");
    await options.click();
    await snap(page, `${prefix}-meal-menu`);
    await page.getByRole("menuitem", { name: "Edit Meal" }).click();
    await expect(page.locator(".side-panel")).toBeVisible();
    await snap(page, `${prefix}-edit-meal`);
  });
}

test("planner meal sheets", async ({ page }) => {
  await page.goto("/planner");
  const options = page.getByRole("button", { name: "Meal options" }).first();
  test.skip((await options.count()) === 0, "No Planned Meal");
  await options.click();
  await page.getByRole("menuitem", { name: "Add slot" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await snap(page, "planner-add-slot");
  await page.goto("/planner");
  await page.getByRole("button", { name: "Meal options" }).first().click();
  await page.getByRole("menuitem", { name: "Delete this Meal" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await snap(page, "planner-delete-meal");
});

test("planner confirm sheet", async ({ page }) => {
  await page.goto("/planner");
  const confirm = page.getByRole("button", { name: "Confirm", exact: true }).first();
  test.skip((await confirm.count()) === 0, "No Meal to confirm");
  await confirm.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await snap(page, "planner-confirm");
});

test("planner reopen sheet", async ({ page }) => {
  await page.goto("/planner");
  const reopen = page.getByRole("button", { name: "Reopen", exact: true }).first();
  test.skip((await reopen.count()) === 0, "No Meal to reopen");
  await reopen.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await snap(page, "planner-reopen");
});

// Add a Meal, then Start from scratch: the New Meal form.
test("planner add meal", async ({ page }) => {
  await page.goto("/planner");
  await page.getByRole("button", { name: /^Add Meal on / }).first().click();
  await snap(page, "planner-add-meal");
  await page.getByRole("button", { name: /Start from scratch/ }).click();
  await snap(page, "planner-new-meal");
});

// Edit on Needs confirmation's first Meal: the Confirm sheet.
test("needs confirmation edit", async ({ page }) => {
  await page.goto("/needs-confirmation");
  const edit = page.getByRole("button", { name: "Edit", exact: true }).first();
  test.skip((await edit.count()) === 0, "No Meal to confirm");
  await edit.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await snap(page, "needs-confirmation-edit");
});

// Edit Recipe's Food Categories, with the first chip removed and the picker
// open. Neither is saved until the form is.
test("recipe food categories", async ({ page }) => {
  const href = await firstRow(page, "/recipes");
  test.skip(!href, "No Recipe to show");
  await page.goto(`${href}/edit`);
  // A chip is a list item, which an Ingredient row isn't.
  const remove = page.getByRole("listitem").getByRole("button", { name: /^Remove / }).first();
  test.skip((await remove.count()) === 0, "No Food Category on the Recipe");
  await remove.click();
  await expect(page.getByRole("button", { name: /^Bring back / })).toBeVisible();
  await page.getByRole("button", { name: "Add category", exact: true }).click();
  await snap(page, "edit-recipe-categories");
});
