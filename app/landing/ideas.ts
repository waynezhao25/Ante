export const pactIdeas = [
  { slug: "run", activity: "Run 3 km" },
  { slug: "read", activity: "Read 10 pages" },
  { slug: "code", activity: "Solve a coding problem" },
  { slug: "guitar", activity: "Practice guitar for 20 minutes" },
];

export function pactIdea(slug: unknown) {
  return pactIdeas.find((idea) => idea.slug === slug);
}
