const MAX_WORDS = 14;

export default {
  extends: ["@commitlint/config-conventional"],
  plugins: [
    {
      rules: {
        "header-max-words": ({ header }) => {
          const words = (header ?? "").trim().split(/\s+/).length;
          return [
            words <= MAX_WORDS,
            `header has ${String(words)} words, the limit is ${String(MAX_WORDS)}`,
          ];
        },
      },
    },
  ],
  rules: {
    "header-max-words": [2, "always"],
    // Dependabot writes long lines in the body.
    "body-max-line-length": [0],
    "footer-max-line-length": [0],
  },
};
