# Keep secrets in the vault

Arbor's vault holds API keys, tokens and passwords **encrypted**, under a key in your computer's keychain, and logs
**every use**: which connector action, from which session, and when.

- The model **never sees a value**. It sees the names (`vault_list`) and can ask you to add one (`vault_ask`): you
  type it in a password box.
- A connector's action gets the secret it asks for by name.
- The key button above the Sessions list (**Arbor: Manage the Vault**) opens the vault in a tab: search, add, rename,
  change or remove a secret, and see who used it. A value stays hidden until you press Show.
- **Arbor: Show the Vault's Log** shows every use.
