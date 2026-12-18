// Tracks an in-progress template "quick-start" (spec 4.6/7) so
// ExerciseDetail can offer a way to move between the template's other
// exercises — previously Home's quick-start jumped straight into the
// first exercise and stranded the user there with no way to reach the
// rest of the routine. A reactive singleton outside any one screen's
// lifecycle, like restTimer.svelte.ts / ptChat.svelte.ts, so it survives
// navigating from exercise to exercise.
export interface TemplateSessionExercise {
  slug: string;
  name: string;
}

class TemplateSession {
  templateName = $state<string | null>(null);
  exercises = $state<TemplateSessionExercise[]>([]);

  start(name: string, exercises: TemplateSessionExercise[]): void {
    this.templateName = name;
    this.exercises = exercises;
  }

  /** Dismisses the session bar — doesn't touch any logged data, just stops offering the "move between exercises" UI. */
  end(): void {
    this.templateName = null;
    this.exercises = [];
  }
}

export const templateSession = new TemplateSession();
