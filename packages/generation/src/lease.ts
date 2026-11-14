// Serialize renewals and drain an in-flight write before releasing the executor.
export function maintainLease(renew: () => Promise<void>) {
  let pending: Promise<void> | undefined;
  const timer = setInterval(() => {
    if (!pending)
      pending = renew()
        .catch(() => {
          // A database outage must not extend a lease locally or resubmit the model request.
        })
        .finally(() => {
          pending = undefined;
        });
  }, 30000);
  timer.unref?.();
  return async () => {
    clearInterval(timer);
    await pending;
  };
}
