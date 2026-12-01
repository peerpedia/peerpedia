declare module "bananamark-codemirror" {
  export function bananamark(options: {
    dialect: ReturnType<typeof import("bananamark").defineDialect>;
  }): import("@codemirror/state").Extension;
}
