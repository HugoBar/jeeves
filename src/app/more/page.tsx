import { t } from "@/strings";
import { LinkRow } from "../_components/list-row/list-row";
import { inTopMenu, moreLinks } from "../_helpers/menu-items";
import styles from "./more.module.css";

export default function MorePage() {
  return (
    <section>
      <h1 className={styles.moreTitle}>{t("nav.more")}</h1>
      <ul className="list">
        {moreLinks.map(({ href, label, description }) => (
          <li key={href} className={inTopMenu(href) ? styles.morePhoneOnly : undefined}>
            <LinkRow href={href}>
              <span className="list-row-text">
                <span className="list-row-title">{t(label)}</span>
                <span className="list-row-meta">{t(description)}</span>
              </span>
            </LinkRow>
          </li>
        ))}
      </ul>
    </section>
  );
}
