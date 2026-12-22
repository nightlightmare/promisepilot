Type into either search box, or press **Replay** to type `promise` into both with the same rhythm.
Both boxes call the same in-page search API (nothing leaves your browser), whose answers take
longer for shorter queries, as a real search often does: "pro" matches more and is slower than
"promise".

On the left, a debounce that only delays calls sends "pro", then "promise"; "promise" answers
first, and then the older "pro" response arrives and overwrites it. The results no longer match the
input, and the badge says so. On the right, `debounceAsync` aborts the request for "pro" as soon as
the request for "promise" starts, and both calls get the "promise" result. Switch the right side to
`latest` to see the same timer as the left side with only the latest request allowed to finish.
