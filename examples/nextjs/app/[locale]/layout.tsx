import type { ReactNode } from "react";

export default async function Layout(props: {
  readonly children: ReactNode;
  readonly params: Promise<{ readonly locale: string }>;
}) {
  const { locale } = await props.params;
  return (
    <html lang={locale}>
      <body>{props.children}</body>
    </html>
  );
}
