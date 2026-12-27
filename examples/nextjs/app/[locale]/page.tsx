import Link from "next/link";
import { notFound } from "next/navigation";
import * as m from "../../generated/l10n/web/messages.js";
import { isLocale, localeName, locales } from "../../generated/l10n/web/runtime.js";
import { Visits } from "./Visits";

export const dynamicParams = false;
export const generateStaticParams = () => locales.map((locale) => ({ locale }));

export default async function Page(props: {
  readonly params: Promise<{ readonly locale: string }>;
}) {
  const { locale } = await props.params;
  if (!isLocale(locale)) notFound();
  const other = locales.find((each) => each !== locale) ?? locale;
  return (
    <main>
      <h1>{m.title({ name: "Ana" }, { locale })}</h1>
      <Visits locale={locale} />
      <Link href={`/${other}`}>
        {m.switchTo({ language: localeName(other, { in: other }) }, { locale: other })}
      </Link>
    </main>
  );
}
