# Migrations

## One statement per migration file

Each `migration.sql` must contain **exactly one top-level SQL statement**.

Prisma's migrate engine applies migration files over the extended query
protocol (prepared statements). On this Citus stack the coordinator pushes a
multi-command string to the workers as a single task, and the workers reject
it:

> ERROR: cannot insert multiple commands into a prepared statement (SQLSTATE 42601)

The same batch runs fine over the simple protocol (e.g. `psql`), which makes
the failure look intermittent — it is not. Split larger schema changes into
sequential single-statement migrations; the timestamps keep them ordered
(see the `20261228120000_users_pq_*` series).

`prisma/citus/distribute.sql` is the exception: it runs through node-pg's
simple query interface, so it may contain multiple statements.
