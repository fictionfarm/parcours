/** Bound an asynchronous private-file read even when the underlying promise never settles. */
export function withReadDeadline(promise, milliseconds, message) {
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds)
    timer.unref?.()
  })
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer))
}
