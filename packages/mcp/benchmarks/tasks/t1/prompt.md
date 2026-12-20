The team of this project can invite a person. Add the job `send-invitation` to the workers plugin.

- The payload is `{ id: string, email: string }`.
- The job sends one email to `email` from `team@acme.example`. Use the transport in `workers/email.ts`.
- The text of the email contains `https://acme.example/invitations/` and the `id`.
- A worker can run the same invitation again after a crash. Two runs for one `id` send one email, also
  when a new process does the second run.
- When the mail provider refuses the request, the run fails, and a later run sends the email.

`netscript generate plugins` runs after you finish. Do not edit generated files.
