// The hosts in site.config.json, typed. One file feeds both the page and the CSP step.
import site from "../../site.config.json";
import type { SiteHosts } from "./base";

/** The UTC day a build of the free preview shows (ADR-0037), or null for a site that updates. */
export const SAVED_DAY: string | null = site.savedDay;

export const SITE_HOSTS: SiteHosts = { production: site.production, preview: site.preview };
