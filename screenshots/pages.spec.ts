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
