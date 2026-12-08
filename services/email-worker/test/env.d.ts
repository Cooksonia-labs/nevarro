declare module 'cloudflare:test' {
  // Declaration merging is the point: this widens the pool's `env` to the
  // bindings `wrangler types` generates. It has no members of its own, so the
  // empty-interface rule fires on what is really a module augmentation.
  // eslint-disable-next-line @typescript-eslint/no-empty-object-type
  interface ProvidedEnv extends Env {}
}
