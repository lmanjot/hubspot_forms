import type { Language } from "./schema";

/**
 * Address lookup against the official Swiss building address register
 * (swisstopo / BFS GWR) via the public geo.admin.ch search API.
 * Every result is a real building address and always carries a house number,
 * which is what our factoring partner validates against.
 */

export type AddressMode = "search" | "verified" | "manual";

export type AddressParts = {
  street: string;
  number: string;
};

export type VerifiedAddress = {
  street: string;
  number: string;
  zip: string;
  city: string;
};

export const ADDRESS_COUNTRIES: Record<Language, { label: string; value: string }[]> = {
  de: [
    { label: "Schweiz", value: "Switzerland" },
    { label: "Liechtenstein", value: "Liechtenstein" },
    { label: "Deutschland", value: "Germany" },
    { label: "Österreich", value: "Austria" },
    { label: "Frankreich", value: "France" },
    { label: "Italien", value: "Italy" },
    { label: "Anderes Land", value: "Other" },
  ],
  en: [
    { label: "Switzerland", value: "Switzerland" },
    { label: "Liechtenstein", value: "Liechtenstein" },
    { label: "Germany", value: "Germany" },
    { label: "Austria", value: "Austria" },
    { label: "France", value: "France" },
    { label: "Italy", value: "Italy" },
    { label: "Other country", value: "Other" },
  ],
};

const GEO_ADMIN_SEARCH = "https://api3.geo.admin.ch/rest/services/api/SearchServer";

// "12", "12a", "12 b", "57.3", "12/14", "12-14", "3bis"
const HOUSE_NUMBER_RE = /^\d+\s?[a-zA-Z]{0,3}(?:\s?[./-]\s?\d+[a-zA-Z]{0,3})?$/;
// Splits "Bahnhofstrasse 12a" into street + number (number must start with a digit).
const STREET_NUMBER_SPLIT_RE = /^(.*?\D)\s+(\d+\s?[a-zA-Z]{0,3}(?:\s?[./-]\s?\d+[a-zA-Z]{0,3})?)$/;

export function isValidHouseNumber(value: string) {
  return HOUSE_NUMBER_RE.test(value.trim());
}

export function splitStreetAndNumber(address: string): AddressParts {
  const trimmed = address.trim().replace(/\s+/g, " ");
  const match = trimmed.match(STREET_NUMBER_SPLIT_RE);
  if (!match) return { street: trimmed, number: "" };
  return { street: match[1].trim().replace(/,$/, ""), number: match[2].trim() };
}

export function joinStreetAndNumber(parts: AddressParts) {
  return [parts.street.trim(), parts.number.trim()].filter(Boolean).join(" ");
}

function stripTags(input: string) {
  return input.replace(/<[^>]*>/g, "");
}

/** Label format from geo.admin: "Bleicherweg 72 <b>8002 Zürich</b>" */
export function parseGeoAdminLabel(label: string): VerifiedAddress | null {
  const match = label.match(/^(.*?)\s*<b>\s*(\d{4})\s+(.+?)\s*<\/b>\s*$/);
  if (!match) return null;
  const streetLine = stripTags(match[1]).trim();
  const parts = splitStreetAndNumber(streetLine);
  if (!parts.street || !parts.number) return null;
  return {
    street: parts.street,
    number: parts.number,
    zip: match[2],
    city: stripTags(match[3]).trim(),
  };
}

export async function searchSwissAddresses(
  query: string,
  signal?: AbortSignal
): Promise<VerifiedAddress[]> {
  const url = new URL(GEO_ADMIN_SEARCH);
  url.searchParams.set("type", "locations");
  url.searchParams.set("origins", "address");
  url.searchParams.set("limit", "8");
  url.searchParams.set("searchText", query);

  const res = await fetch(url.toString(), { signal });
  if (!res.ok) throw new Error(`Address search failed (${res.status})`);
  const json = (await res.json()) as { results?: Array<{ attrs?: { label?: string } }> };

  const seen = new Set<string>();
  const out: VerifiedAddress[] = [];
  for (const result of json.results ?? []) {
    const parsed = parseGeoAdminLabel(result.attrs?.label ?? "");
    if (!parsed) continue;
    const key = formatAddressLine(parsed);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(parsed);
  }
  return out;
}

export function formatAddressLine(a: VerifiedAddress) {
  return `${a.street} ${a.number}, ${a.zip} ${a.city}`;
}

function normalizeForCompare(input: string) {
  return input
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/strasse\b/g, "str")
    .replace(/str\./g, "str")
    .replace(/[^a-z0-9]/g, "");
}

/**
 * Checks an address already stored in HubSpot against the register.
 * Returns the canonical register version if it matches exactly (street, number, zip).
 */
export async function findMatchingSwissAddress(
  address: string,
  zip: string,
  city: string
): Promise<VerifiedAddress | null> {
  const parts = splitStreetAndNumber(address);
  if (!parts.number || !/^\d{4}$/.test(zip.trim())) return null;
  const results = await searchSwissAddresses(`${address} ${zip} ${city}`.trim());
  const wantStreet = normalizeForCompare(parts.street);
  const wantNumber = normalizeForCompare(parts.number);
  return (
    results.find(
      (r) =>
        r.zip === zip.trim() &&
        normalizeForCompare(r.number) === wantNumber &&
        normalizeForCompare(r.street) === wantStreet
    ) ?? null
  );
}

export type AddressErrorKey = "address" | "address_number" | "zip" | "city" | "country";

export function validateAddress(
  mode: AddressMode,
  parts: AddressParts,
  values: Record<string, string>,
  language: Language
): Partial<Record<AddressErrorKey, string>> {
  const de = language === "de";
  const errors: Partial<Record<AddressErrorKey, string>> = {};
  const required = de ? "Bitte füllen Sie dieses Feld aus." : "Please complete this field.";

  if (mode === "search") {
    errors.address = de
      ? "Bitte wählen Sie Ihre Adresse aus der Liste aus (oder geben Sie sie manuell ein)."
      : "Please select your address from the list (or enter it manually).";
    return errors;
  }

  if (mode === "verified") {
    if (!(values.address ?? "").trim() || !(values.zip ?? "").trim() || !(values.city ?? "").trim()) {
      errors.address = required;
    }
    return errors;
  }

  // manual
  const country = (values.country ?? "").trim();
  if (!parts.street.trim()) errors.address = required;
  if (!parts.number.trim()) {
    errors.address_number = de
      ? "Bitte geben Sie Ihre Hausnummer an."
      : "Please enter your house number.";
  } else if (!isValidHouseNumber(parts.number)) {
    errors.address_number = de
      ? "Bitte geben Sie eine gültige Hausnummer ein (z. B. 12 oder 12a)."
      : "Please enter a valid house number (e.g. 12 or 12a).";
  }
  const zip = (values.zip ?? "").trim();
  if (!zip) errors.zip = required;
  else if ((country === "Switzerland" || country === "Liechtenstein") && !/^\d{4}$/.test(zip)) {
    errors.zip = de
      ? "Schweizer Postleitzahlen haben 4 Ziffern."
      : "Swiss postal codes have 4 digits.";
  }
  if (!(values.city ?? "").trim()) errors.city = required;
  if (!country) errors.country = required;
  return errors;
}
