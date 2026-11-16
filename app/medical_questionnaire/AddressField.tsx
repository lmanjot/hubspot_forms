"use client";

import { useEffect, useRef, useState } from "react";
import {
  ADDRESS_COUNTRIES,
  formatAddressLine,
  joinStreetAndNumber,
  searchSwissAddresses,
  splitStreetAndNumber,
  type AddressErrorKey,
  type AddressMode,
  type AddressParts,
  type VerifiedAddress,
} from "./address";
import type { Language } from "./schema";

type Props = {
  language: Language;
  mode: AddressMode;
  parts: AddressParts;
  values: Record<string, string>;
  errors: Partial<Record<AddressErrorKey, string>>;
  onModeChange: (mode: AddressMode) => void;
  onPartsChange: (parts: AddressParts) => void;
  onValuesChange: (patch: Record<string, string>) => void;
};

export default function AddressField({
  language,
  mode,
  parts,
  values,
  errors,
  onModeChange,
  onPartsChange,
  onValuesChange,
}: Props) {
  const de = language === "de";
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [loading, setLoading] = useState(false);
  const [searchFailed, setSearchFailed] = useState(false);
  const [suggestions, setSuggestions] = useState<VerifiedAddress[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (mode !== "search") return;
    const q = query.trim();
    if (q.length < 3) {
      setSuggestions([]);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      try {
        setLoading(true);
        const results = await searchSwissAddresses(q, controller.signal);
        setSuggestions(results);
        setActiveIndex(results.length > 0 ? 0 : -1);
        setSearchFailed(false);
      } catch (err) {
        if ((err as Error)?.name === "AbortError") return;
        console.error("Address search error", err);
        setSuggestions([]);
        setSearchFailed(true);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      controller.abort();
      clearTimeout(timeout);
    };
  }, [query, mode]);

  function selectSuggestion(item: VerifiedAddress) {
    onPartsChange({ street: item.street, number: item.number });
    onValuesChange({
      address: joinStreetAndNumber(item),
      zip: item.zip,
      city: item.city,
      country: "Switzerland",
    });
    onModeChange("verified");
    setSuggestions([]);
    setQuery("");
  }

  function startSearch() {
    const current = [values.address, values.zip, values.city].filter(Boolean).join(" ");
    setQuery(current);
    onModeChange("search");
    setTimeout(() => inputRef.current?.focus(), 0);
  }

  function startManual() {
    const fromQuery = mode === "search" && query.trim() ? splitStreetAndNumber(query) : null;
    const next = fromQuery ?? splitStreetAndNumber(values.address ?? "");
    onPartsChange(next);
    onValuesChange({
      address: joinStreetAndNumber(next),
      country: values.country || "Switzerland",
    });
    onModeChange("manual");
  }

  function updateManualPart(patch: Partial<AddressParts>) {
    const next = { ...parts, ...patch };
    onPartsChange(next);
    onValuesChange({ address: joinStreetAndNumber(next) });
  }

  const label = de ? "Wohnadresse" : "Home address";
  const required = <span className="field-required">*</span>;

  if (mode === "verified") {
    return (
      <div className="field grid-full">
        <div className="field-label-row">
          <label className="field-label">
            {label} {required}
          </label>
        </div>
        <div className="address-confirmed">
          <span className="address-confirmed-check" aria-hidden />
          <div className="address-confirmed-text">
            <strong>{values.address}</strong>
            <span>
              {values.zip} {values.city}
            </span>
          </div>
          <button type="button" className="address-link" onClick={startSearch}>
            {de ? "Ändern" : "Change"}
          </button>
        </div>
        <div className="address-hint">
          {de
            ? "Adresse bestätigt (amtliches Gebäudeadressverzeichnis der Schweiz)."
            : "Address confirmed (official Swiss building address register)."}
        </div>
        {errors.address && <div className="field-error">{errors.address}</div>}
      </div>
    );
  }

  if (mode === "manual") {
    const countries = ADDRESS_COUNTRIES[language];
    return (
      <>
        <div className="field grid-full">
          <div className="field-label-row address-label-row">
            <label className="field-label">
              {label} {required}
            </label>
            <button type="button" className="address-link" onClick={startSearch}>
              {de ? "Adresse suchen" : "Search address"}
            </button>
          </div>
          <div className="address-street-row">
            <input
              type="text"
              className="input"
              autoComplete="address-line1"
              placeholder={de ? "Strasse" : "Street"}
              aria-label={de ? "Strasse" : "Street"}
              value={parts.street}
              onChange={(e) => updateManualPart({ street: e.target.value })}
            />
            <input
              type="text"
              className="input"
              placeholder={de ? "Nr." : "No."}
              aria-label={de ? "Hausnummer" : "House number"}
              value={parts.number}
              onChange={(e) => updateManualPart({ number: e.target.value })}
            />
          </div>
          {errors.address && <div className="field-error">{errors.address}</div>}
          {errors.address_number && <div className="field-error">{errors.address_number}</div>}
        </div>
        <div className="field">
          <label className="field-label">
            {de ? "Postleitzahl" : "Postal code"} {required}
          </label>
          <input
            type="text"
            className="input"
            autoComplete="postal-code"
            inputMode={values.country === "Switzerland" ? "numeric" : "text"}
            value={values.zip ?? ""}
            onChange={(e) => onValuesChange({ zip: e.target.value })}
          />
          {errors.zip && <div className="field-error">{errors.zip}</div>}
        </div>
        <div className="field">
          <label className="field-label">
            {de ? "Ort" : "City"} {required}
          </label>
          <input
            type="text"
            className="input"
            autoComplete="address-level2"
            value={values.city ?? ""}
            onChange={(e) => onValuesChange({ city: e.target.value })}
          />
          {errors.city && <div className="field-error">{errors.city}</div>}
        </div>
        <div className="field">
          <label className="field-label">
            {de ? "Land" : "Country"} {required}
          </label>
          <select
            className="select"
            value={values.country ?? ""}
            onChange={(e) => onValuesChange({ country: e.target.value })}
          >
            <option value="">{de ? "Bitte auswählen..." : "Select..."}</option>
            {countries.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          {errors.country && <div className="field-error">{errors.country}</div>}
        </div>
      </>
    );
  }

  // search mode
  const showDropdown = focused && query.trim().length >= 3;
  return (
    <div className="field grid-full">
      <div className="field-label-row">
        <label className="field-label" htmlFor="address-search">
          {label} {required}
        </label>
      </div>
      <div className="address-autocomplete">
        <input
          id="address-search"
          ref={inputRef}
          type="text"
          className="input"
          autoComplete="off"
          role="combobox"
          aria-expanded={showDropdown && suggestions.length > 0}
          aria-autocomplete="list"
          placeholder={de ? "Strasse und Hausnummer eingeben, z. B. Bahnhofstrasse 12" : "Type street and house number, e.g. Bahnhofstrasse 12"}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          onKeyDown={(e) => {
            if (!suggestions.length) return;
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setActiveIndex((i) => Math.min(i + 1, suggestions.length - 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setActiveIndex((i) => Math.max(i - 1, 0));
            } else if (e.key === "Enter" && activeIndex >= 0) {
              e.preventDefault();
              selectSuggestion(suggestions[activeIndex]);
            }
          }}
        />
        {showDropdown && (
          <div className="address-suggestions" role="listbox">
            {loading && suggestions.length === 0 && (
              <div className="address-suggestions-note">
                {de ? "Adressen werden gesucht ..." : "Searching addresses..."}
              </div>
            )}
            {!loading && suggestions.length === 0 && (
              <div className="address-suggestions-note">
                {searchFailed
                  ? de
                    ? "Die Adresssuche ist gerade nicht erreichbar."
                    : "Address search is unavailable right now."
                  : de
                    ? "Keine Adresse gefunden. Bitte Hausnummer und Ort prüfen."
                    : "No address found. Please check the house number and town."}
              </div>
            )}
            {suggestions.map((item, index) => (
              <button
                key={formatAddressLine(item)}
                type="button"
                role="option"
                aria-selected={index === activeIndex}
                className={`address-suggestion ${index === activeIndex ? "address-suggestion-active" : ""}`}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActiveIndex(index)}
                onClick={() => selectSuggestion(item)}
              >
                <strong>
                  {item.street} {item.number}
                </strong>
                <span>
                  {item.zip} {item.city}
                </span>
              </button>
            ))}
            {!loading && (
              <button
                type="button"
                className="address-suggestion address-suggestion-manual"
                onMouseDown={(e) => e.preventDefault()}
                onClick={startManual}
              >
                {de ? "Adresse nicht dabei? Manuell eingeben" : "Address not listed? Enter it manually"}
              </button>
            )}
          </div>
        )}
      </div>
      <div className="address-hint">
        {de ? "Wohnen Sie nicht in der Schweiz oder fehlt Ihre Adresse? " : "Not living in Switzerland, or address missing? "}
        <button type="button" className="address-link" onClick={startManual}>
          {de ? "Adresse manuell eingeben" : "Enter address manually"}
        </button>
      </div>
      {errors.address && <div className="field-error">{errors.address}</div>}
    </div>
  );
}
