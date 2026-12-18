import type { CardioModality, MuscleCategory } from './db/schema';

export type Route =
  | { name: 'home' }
  | { name: 'timeline'; jumpToDate: string | null }
  | { name: 'progress'; focus: 'calories' | null }
  | { name: 'metrics' }
  | { name: 'meal' }
  | { name: 'meal-history' }
  | { name: 'config'; openTemplateForm: boolean; openMarkerForm: 'goal' | 'event' | null }
  | { name: 'credits' }
  | { name: 'category'; category: MuscleCategory }
  | { name: 'group'; category: MuscleCategory; group: string }
  | { name: 'group-exercises'; category: MuscleCategory; group: string }
  | { name: 'muscle-exercises'; category: MuscleCategory; group: string; muscleSlug: string }
  | { name: 'exercise'; exerciseSlug: string }
  | { name: 'cardio-log'; modality: CardioModality }
  | { name: 'not-found' };

const CATEGORIES: readonly MuscleCategory[] = ['push', 'pull', 'legs', 'cardio', 'other'];
const CARDIO_MODALITIES: readonly CardioModality[] = ['treadmill', 'cycle', 'stairmaster', 'rower', 'boxing', 'bjj', 'ninjutsu', 'other'];

function isCategory(value: string): value is MuscleCategory {
  return (CATEGORIES as readonly string[]).includes(value);
}

function isCardioModality(value: string): value is CardioModality {
  return (CARDIO_MODALITIES as readonly string[]).includes(value);
}

export function parseRoute(path: string): Route {
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);

  if (parts.length === 0) return { name: 'home' };
  if (parts[0] === 'timeline' && parts.length === 1) return { name: 'timeline', jumpToDate: null };
  if (parts[0] === 'timeline' && parts[1] && parts.length === 2) {
    return { name: 'timeline', jumpToDate: parts[1] };
  }
  if (parts[0] === 'progress' && parts.length === 1) return { name: 'progress', focus: null };
  // Meal logger's "See calorie trend" shortcut — same deep-link shape as
  // config/new-template below.
  if (parts[0] === 'progress' && parts[1] === 'calories' && parts.length === 2) {
    return { name: 'progress', focus: 'calories' };
  }
  if (parts[0] === 'metrics' && parts.length === 1) return { name: 'metrics' };
  if (parts[0] === 'meal' && parts.length === 1) return { name: 'meal' };
  if (parts[0] === 'meal' && parts[1] === 'history' && parts.length === 2) return { name: 'meal-history' };
  if (parts[0] === 'config' && parts.length === 1) {
    return { name: 'config', openTemplateForm: false, openMarkerForm: null };
  }
  // Home's "+ Add template" shortcut (spec: quick-start a template without
  // digging through Config first) — lands on Config with the new-template
  // form already open, same shape as Timeline's jumpToDate deep link.
  if (parts[0] === 'config' && parts[1] === 'new-template' && parts.length === 2) {
    return { name: 'config', openTemplateForm: true, openMarkerForm: null };
  }
  // Same idea from Progress's "+ Goal line"/"+ Event marker" shortcuts.
  if (parts[0] === 'config' && parts[1] === 'new-goal-marker' && parts.length === 2) {
    return { name: 'config', openTemplateForm: false, openMarkerForm: 'goal' };
  }
  if (parts[0] === 'config' && parts[1] === 'new-event-marker' && parts.length === 2) {
    return { name: 'config', openTemplateForm: false, openMarkerForm: 'event' };
  }
  if (parts[0] === 'credits' && parts.length === 1) return { name: 'credits' };
  if (parts[0] === 'exercise' && parts.length === 2) return { name: 'exercise', exerciseSlug: parts[1] };
  if (parts[0] === 'cardio' && parts[1] && isCardioModality(parts[1]) && parts.length === 2) {
    return { name: 'cardio-log', modality: parts[1] };
  }

  if (parts[0] === 'category' && parts[1] && isCategory(parts[1])) {
    const category = parts[1];
    if (parts.length === 2) return { name: 'category', category };

    if (parts[2] === 'group' && parts[3]) {
      const group = parts[3];
      if (parts.length === 4) return { name: 'group', category, group };
      if (parts[4] === 'all' && parts.length === 5) return { name: 'group-exercises', category, group };
      if (parts[4] === 'muscle' && parts[5] && parts.length === 6) {
        return { name: 'muscle-exercises', category, group, muscleSlug: parts[5] };
      }
    }
  }

  return { name: 'not-found' };
}

class Router {
  path = $state(window.location.pathname);

  navigate(path: string, opts: { replace?: boolean } = {}): void {
    if (opts.replace) {
      window.history.replaceState({}, '', path);
    } else {
      window.history.pushState({}, '', path);
    }
    this.path = window.location.pathname;
    window.scrollTo(0, 0);
  }
}

export const router = new Router();

window.addEventListener('popstate', () => {
  router.path = window.location.pathname;
});

/** Back to wherever the user actually came from when there's history to go to, home otherwise (e.g. a deep link opened fresh). */
export function goBack(): void {
  if (window.history.length > 1) {
    window.history.back();
  } else {
    router.navigate('/');
  }
}
