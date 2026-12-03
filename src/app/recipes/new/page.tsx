import { getDb } from "@/db";
import { listPickableProducts } from "@/db/recipes";
import { t } from "@/strings";
import { loadCategoryOptions } from "../../categories/category-options";
import { BackLink } from "../../_components/list-row/list-row";
import { createRecipeAction } from "../actions";
import { RecipeForm } from "../recipe-form";
import styles from "../recipe-form.module.css";

export default async function NewRecipePage() {
  const [products, categories] = await Promise.all([
    listPickableProducts(getDb()),
    loadCategoryOptions(getDb()),
  ]);

  return (
    <section className={`page-form ${styles.page}`}>
      <BackLink href="/recipes">{t("recipes.title")}</BackLink>
      <div className="page-toolbar">
        <h1>{t("recipes.newTitle")}</h1>
      </div>
      <RecipeForm
        action={createRecipeAction}
        initialValues={{
          name: "",
          portions: "",
          steps: "",
          prepTimeMinutes: "",
          sourceUrl: "",
          ingredients: [],
          categoryOverrides: [],
        }}
        products={products}
        categories={categories}
        submitLabel={t("recipes.create")}
      />
    </section>
  );
}
