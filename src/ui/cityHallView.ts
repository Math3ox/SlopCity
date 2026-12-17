import {
  CLASS_HELP,
  CLASS_LABELS,
  type CityHallAction,
  type CityHallStatus,
  POLLUTION_TAX_HELP,
  POLLUTION_TAX_NAMES,
} from '../shared/cityhall';
import { MAX_TAX_RATE, MIN_TAX_RATE } from '../shared/budget';

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls = '',
  text = '',
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

const money = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} §`;
const num = (n: number) => Math.round(n).toLocaleString('fr-FR');

/** Ce que l'onglet demande à la mairie. */
export type HallAct = (action: CityHallAction, a?: number, b?: number | null) => void;

/** Ligne avec curseur : libellé, curseur, valeur affichée pendant qu'on glisse. */
function slider(
  label: string,
  min: number,
  max: number,
  step: number,
  value: number,
  format: (v: number) => string,
  onChange: (v: number) => void,
): { row: HTMLElement; out: HTMLOutputElement } {
  const row = el('label', 'tax hall-slider');
  const input = el('input');
  input.type = 'range';
  input.min = String(min);
  input.max = String(max);
  input.step = String(step);
  input.value = String(value);
  const out = el('output', '', format(value));
  input.addEventListener('input', () => (out.textContent = format(Number(input.value))));
  input.addEventListener('change', () => onChange(Number(input.value)));
  row.append(el('span', '', label), input, out);
  return { row, out };
}

function locked(level: number, what: string): HTMLElement {
  return el('p', 'hall-locked', `Niveau ${level} : ${what}.`);
}

/** Onglet « Hôtel de ville » du panneau de la mairie. */
export function renderCityHall(s: CityHallStatus, act: HallAct): HTMLElement[] {
  const out: HTMLElement[] = [];
  const current = s.levels[s.level - 1];
  const head = el('div', 'tier-head');
  const ico = el('i', 'ico');
  ico.style.setProperty('--i', '44');
  head.append(ico, el('strong', '', `Niveau ${s.level} sur 5 · ${current?.name ?? ''}`));
  out.push(head);
  if (!s.built) {
    out.push(
      el(
        'p',
        'grand-note',
        'Construisez l’hôtel de ville (onglet Objectifs, palier « Bourg ») pour débloquer ces fonctions.',
      ),
    );
  }

  // Prochain agrandissement.
  const next = s.levels[s.level];
  if (next) {
    const card = el('section', 'grand');
    const h = el('div', 'grand-head');
    const i = el('i', 'ico');
    i.style.setProperty('--i', '44');
    h.append(i, el('strong', '', `Niveau ${next.level} : ${next.name}`));
    card.append(h, el('p', '', `Débloque : ${next.unlocks.join(', ')}.`));
    const goal = el('div', `goal${s.population >= next.population ? ' done' : ''}`);
    goal.append(
      el('span', 'goal-label', `${s.population >= next.population ? '✓' : '○'} Habitants`),
      el('span', 'goal-value', `${num(s.population)} / ${num(next.population)}`),
    );
    const bar = el('div', 'grand-bar');
    const fill = el('i');
    fill.style.width = `${Math.round(Math.min(1, s.population / next.population) * 100)}%`;
    bar.append(fill);
    goal.append(bar);
    card.append(goal);
    card.append(el('p', 'grand-effect', `Entretien en plus : ${money(next.upkeep)} par mois.`));
    const actions = el('div', 'grand-actions');
    const b = el('button', 'wide', `Agrandir · ${money(next.cost)}`);
    b.disabled = s.upgradeProblem !== null;
    if (s.upgradeProblem) b.title = s.upgradeProblem;
    b.addEventListener('click', () => act('upgrade'));
    actions.append(b);
    card.append(actions);
    if (s.upgradeProblem) card.append(el('p', 'grand-note', s.upgradeProblem));
    out.push(card);
  } else {
    out.push(el('p', 'grand-effect', 'L’hôtel de ville est au plus grand : tout est débloqué.'));
  }

  // Niveau 2 : impôts par classe sociale.
  out.push(el('h3', '', 'Impôts par classe sociale'));
  if (s.active >= 2) {
    out.push(
      el(
        'p',
        'grand-note',
        `Sans taux propre, une classe paie le taux résidentiel de la ville (${s.cityRate} %).`,
      ),
    );
    s.classes.forEach((c, k) => {
      const own = s.classRates[k] ?? null;
      const rate = own ?? s.cityRate;
      const { row } = slider(
        CLASS_LABELS[k] ?? '',
        MIN_TAX_RATE,
        MAX_TAX_RATE,
        1,
        rate,
        (v) => `${v} %`,
        (v) => act('classRate', k, v),
      );
      row.classList.toggle('inherited', own === null);
      const reset = el('button', 'small', 'ville');
      reset.type = 'button';
      reset.title = 'Revenir au taux de la ville';
      reset.disabled = own === null;
      reset.addEventListener('click', (e) => {
        e.preventDefault();
        act('classRate', k, null);
      });
      row.append(reset);
      out.push(row);
      out.push(
        el(
          'p',
          'hall-sub',
          `${CLASS_HELP[k] ?? ''} · ${num(c.residents)} hab. · ${money(c.taxes)} par mois`,
        ),
      );
    });
  } else out.push(locked(2, 'un taux d’impôt pour les foyers modestes, moyens et aisés'));

  // Niveau 3 : budget poste par poste.
  out.push(el('h3', '', 'Budget des services publics'));
  if (s.active >= 3) {
    out.push(
      el(
        'p',
        'grand-note',
        'Un service mieux payé couvre plus loin et plus fort ; à 50 % il coûte moitié moins mais protège mal.',
      ),
    );
    for (const sv of s.services) {
      const { row } = slider(
        sv.label,
        50,
        150,
        10,
        sv.funding,
        (v) => `${v} %`,
        (v) => act('funding', sv.structure, v),
      );
      out.push(row);
      out.push(el('p', 'hall-sub', `Entretien : ${money(sv.upkeep)} par mois`));
    }
    out.push(el('p', 'grand-note', 'Ordonnances avancées : panneau des quartiers (M).'));
  } else out.push(locked(3, 'financement de chaque service et ordonnances avancées des quartiers'));

  // Niveau 4 : emprunts et obligations.
  out.push(el('h3', '', 'Emprunts et obligations'));
  if (s.active >= 4) {
    if (s.loans.length) {
      out.push(el('p', '', `Dette restante : ${money(s.debt)}.`));
      s.loans.forEach((l, k) => {
        const card = el('section', 'grand hall-loan');
        card.append(
          el('strong', '', l.name),
          el(
            'p',
            '',
            `${money(l.payment)} par mois, encore ${l.monthsLeft} mois · reste dû ${money(l.remaining)}`,
          ),
        );
        const b = el('button', 'wide', `Solder · ${money(l.remaining)}`);
        b.addEventListener('click', () => act('repay', k));
        card.append(b);
        out.push(card);
      });
    } else out.push(el('p', 'grand-note', 'La ville n’a pas de dette.'));
    for (const o of s.offers) {
      const card = el('section', 'grand hall-loan');
      card.append(
        el('strong', '', `${o.name} · ${money(o.amount)}`),
        el(
          'p',
          '',
          `${String(o.rate).replace('.', ',')} % sur ${o.years} ans : ${money(o.payment)} par mois` +
            ` (${money(o.payment * o.years * 12)} en tout).`,
        ),
      );
      const b = el('button', 'wide', 'Emprunter');
      b.disabled = o.problem !== null;
      if (o.problem) b.title = o.problem;
      b.addEventListener('click', () => act('borrow', o.kind));
      card.append(b);
      if (o.problem) card.append(el('p', 'grand-note', o.problem));
      out.push(card);
    }
  } else out.push(locked(4, 'emprunts à la banque et obligations municipales'));

  // Niveau 5 : taxe pollution, impôts par quartier.
  out.push(el('h3', '', 'Taxe pollution'));
  if (s.active >= 5) {
    const row = el('div', 'hall-choice');
    POLLUTION_TAX_NAMES.forEach((name, k) => {
      const b = el('button', s.pollutionTax === k ? 'active' : '', name);
      b.addEventListener('click', () => act('pollutionTax', k));
      row.append(b);
    });
    out.push(row);
    out.push(el('p', '', POLLUTION_TAX_HELP[s.pollutionTax] ?? ''));
    out.push(
      el(
        'p',
        'grand-effect',
        `${num(s.industrialJobs)} emplois industriels · ${money(s.pollutionIncome)} par mois.`,
      ),
    );
    out.push(el('p', 'grand-note', 'Impôts par quartier : panneau des quartiers (M).'));
  } else out.push(locked(5, 'taxe pollution sur l’industrie et impôts par quartier'));

  out.push(el('h3', '', 'Agrandissements'));
  const list = el('ol', 'tiers');
  for (const l of s.levels) {
    const done = l.level <= s.level;
    const li = el('li', done ? 'reached' : '');
    li.textContent =
      `${done ? '✓' : '○'} ${l.level}. ${l.name}` +
      (l.level > 1 ? ` · ${num(l.population)} hab., ${money(l.cost)}` : '');
    list.append(li);
  }
  out.push(list);
  return out;
}
