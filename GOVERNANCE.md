# How decisions are made

Elakyn is a small project run by [Musubi Research](https://musubiresearch.com). Today it has one maintainer, [@PabloTheThinker](https://github.com/PabloTheThinker), who owns the whole repo in [CODEOWNERS](.github/CODEOWNERS) and reviews and merges pull requests.

- **Design decisions** are written down in [docs/decisions/](docs/decisions/README.md): what was chosen, why, and what it costs. Changing one starts with a new record in a pull request. Open questions are marked **Open** there, and anyone can weigh in on the PR or an issue.
- **What gets worked on** is in [docs/roadmap.md](docs/roadmap.md). To take an item, open an issue with the **Roadmap item** template.
- **Code changes** land through pull requests that pass CI. The rules that must not break are in [docs/handoff.md](docs/handoff.md).
- **Releases** are cut by the maintainer as described in [docs/releasing.md](docs/releasing.md), and every release's checksums are signed.
- **Security reports** go privately through [SECURITY.md](SECURITY.md), never a public issue.

As more people contribute, this page will say how someone becomes a maintainer. There's no such process yet.
