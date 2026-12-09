/** A view still being built. */
export function ComingSoon({ name }: { readonly name: string }) {
  return (
    <section>
      <h2>{name}</h2>
      <p className="muted">Coming soon.</p>
    </section>
  );
}
