import type { ReactNode } from "react";
import { RouteMessages } from "@/i18n/route-messages";

export default function FormatHandlersLayout({ children }: { children: ReactNode }) {
  return (
    <RouteMessages namespaces={["app/(app)/(admin)/format-handlers/page"]}>
      {children}
    </RouteMessages>
  );
}
