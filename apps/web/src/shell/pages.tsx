"use client";

import { strings } from "@globalens/ui";
import Link from "next/link";
import { usePathname } from "next/navigation";

const copy = strings.about;
const pages = [["/attributions", copy.sources], ["/stats", copy.stats], ["/cost", copy.cost], ["/privacy", copy.privacy]] as const;

/** The other pages, in one order and under one name everywhere. */
export function PageLinks({ label, className }: { label: string; className?: string | undefined }) {
  const here = usePathname();
  return <nav aria-label={label} className={className}>
    {pages.map(([href, name]) => <Link key={href} href={href} prefetch={false} aria-current={here?.startsWith(href) ? "page" : undefined}>{name}</Link>)}
  </nav>;
}
