import type { Metadata } from "next";
import Receive from "./Receive";

export const metadata: Metadata = { title: "העלאה מהסטודיו", robots: { index: false } };

export default function Page() {
  return <Receive />;
}
