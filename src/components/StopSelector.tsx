import { useState, type RefObject } from "react";
import type { Stop } from "../domain/types";
import { ErrorState } from "./ErrorState";
import { LoadingState } from "./LoadingState";

type StopSelectorProps = {
  inputRef?: RefObject<HTMLInputElement>;
  query: string;
  onQueryChange: (value: string) => void;
  results: Stop[];
  loading: boolean;
  error: string | null;
  selectedStop: Stop | null;
  disabled?: boolean;
  networkLabel?: string;
  onSelectStop: (stop: Stop) => void;
  onClearStop: () => void;
};

export function StopSelector({
  inputRef,
  query,
  onQueryChange,
  results,
  loading,
  error,
  selectedStop,
  disabled = false,
  networkLabel = "reseau",
  onSelectStop,
  onClearStop
}: StopSelectorProps): JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  const normalizedQuery = query.trim();
  const selectedStopName = selectedStop?.name.trim() ?? "";
  const shouldShowResults = isOpen && normalizedQuery.length > 0 && normalizedQuery !== selectedStopName;

  return (
    <section className="stop-selector stop-selector--compact"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setIsOpen(false); }}
      onKeyDown={(event) => { if (event.key === "Escape") { event.preventDefault(); setIsOpen(false); } }}
    >
      <label className="nav-field__label" htmlFor="stop-search-input">
        Rechercher un arrêt
      </label>

      <div className="search-box search-box--compact">
        <span className="search-box__icon" aria-hidden="true" />
        <input
          ref={inputRef}
          onFocus={() => setIsOpen(true)}
          id="stop-search-input"
          className="search-input"
          type="search"
          value={query}
          disabled={disabled}
          onChange={(event) => {
            setIsOpen(true);
            onQueryChange(event.target.value);
          }}
          placeholder={disabled ? "Choisissez d'abord une ville" : "Nom de l’arrêt"}
          autoComplete="off"
        />

        {selectedStop ? (
          <button type="button" className="ghost-button" onClick={onClearStop}>
            Effacer
          </button>
        ) : null}
      </div>

      {error ? <ErrorState title="Recherche indisponible" message={error} compact /> : null}
      {loading && normalizedQuery ? <LoadingState title="Recherche" message="Mise à jour des arrêts..." compact /> : null}

      {!loading && !error && shouldShowResults ? (
        <div className="results-popover">
          <p className="results-popover__title" role="status">{results.length ? `${results.length} arrêt${results.length > 1 ? "s" : ""}` : ""}</p>
          {results.length === 0 ? (
            <p className="field-empty field-empty--compact">Aucun arrêt correspondant.</p>
          ) : (
            <ul className="results-list">
              {results.map((stop) => {
                const isSelected = stop.id === selectedStop?.id;

                return (
                  <li key={stop.id}>
                    <button
                      type="button"
                      className={`result-button${isSelected ? " result-button--selected" : ""}`}
                      onClick={() => {
                        onSelectStop(stop);
                      }}
                      disabled={disabled}
                    >
                      <span className="result-button__title">{stop.name}</span>
                      <span className="result-button__meta">Arrêt {networkLabel}
                        {stop.searchHint ? " · " + stop.searchHint : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </section>
  );
}
