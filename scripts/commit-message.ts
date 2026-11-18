const headline = /^(feat|fix|refactor|chore): [^A-Z]+$/;
const trailer = /^Co-Authored-By: .+$/;
export const commitMessageRule =
  "Commit messages are one lowercase headline: feat|fix|refactor|chore: summary, with no body.";
export function followsCommitMessageRule(message: string): boolean {
  const [first = "", ...rest] = message.split("\n");
  return (
    headline.test(first) &&
    rest.every((line) => line === "" || trailer.test(line))
  );
}
