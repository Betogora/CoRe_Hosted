declare module "jquery" {
  /** Loaded without a document, as while the page is still being built, the package is a function that takes the window. */
  export default function jQueryFor(window: unknown): unknown;
}
