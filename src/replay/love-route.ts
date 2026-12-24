// LoveAdvBranchInfo indexes previous choices, not the current chapter's answer list.
// Standalone previews without earlier answers start on the first scripted branch.
const routes: Record<string, [string, number, number][]> = {
  adv_love_2305_07_01: [['adv_love_2305_06_01', 1, 1]],
  adv_love_2305_08_02: [['adv_love_2305_06_01', 1, 1]],
  adv_love_2305_08_03: [
    ['adv_love_2305_06_01', 2, 1],
    ['adv_love_2305_06_01', 1, 1],
  ],
  adv_love_2411_08_03: [['adv_love_2411_07_01', 0, 0]],
};

const prefix = 'idoly.replay.route.';
export type LoveEnding = { name: string; choices: [number, number][] };

export function matchEnding(rules: readonly LoveEnding[] | undefined, answers: readonly number[]) {
  return rules?.find((rule) => rule.choices.every(([group, option]) => answers[group] === option));
}

export function endingTitle(rules: readonly LoveEnding[] | undefined, answers: readonly number[]) {
  return matchEnding(rules, answers)?.name;
}

export function rememberAnswers(chapter: string, answers: readonly number[]) {
  if (!Object.values(routes).some((group) => group.some(([id]) => chapter === id))) return;
  try {
    sessionStorage.setItem(prefix + chapter, JSON.stringify(answers));
  } catch {
    // Storage is optional in private browsing.
  }
}

export function chapterRoute(chapter: string) {
  return (routes[chapter] ?? []).map(([source, question, value]): 0 | 1 => {
    try {
      const answer = JSON.parse(sessionStorage.getItem(prefix + source) ?? '[]')[question];
      return Number.isInteger(answer) && answer !== value ? 1 : 0;
    } catch {
      return 0;
    }
  });
}
