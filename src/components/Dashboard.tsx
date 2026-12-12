import type { WatchSelection } from "../domain/types";
import { CombinedStopDiagram } from "./CombinedStopDiagram";

type DashboardProps = {
  selections: WatchSelection[];
  selectedCityLabel: string;
  hasSelectedCity: boolean;
};

export function Dashboard({ selections, selectedCityLabel, hasSelectedCity }: DashboardProps): JSX.Element {
  if (!hasSelectedCity) {
    return <section className="dashboard-stack" aria-hidden="true" />;
  }

  if (selections.length === 0) {
    return (
      <section className="card dashboard-empty">
        <span className="section-kicker">Votre trajet commence ici</span>
        <h2>Quel départ attendez-vous ?</h2>
        <p>
          Recherchez votre arrêt, choisissez votre direction et les lignes à suivre.
          Vous pouvez enregistrer deux arrêts et les retrouver à chaque visite.
        </p>
        <p className="dashboard-empty__city">Réseau : {selectedCityLabel}</p>
      </section>
    );
  }

  return (
    <section className="dashboard-stack">
      {selections.map((selection) => (
        <CombinedStopDiagram key={JSON.stringify(selection)} selection={selection} />
      ))}
    </section>
  );
}
