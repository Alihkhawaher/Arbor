# Keep secrets in the vault

Arbor's vault holds API keys, tokens and passwords **encrypted**, under a key in your computer's keychain, and logs
**every use**: which connector action, from which session, and when.

- The model **never sees a value**. It sees the names (`vault_list`) and can ask you to add one (`vault_ask`): you
  type it in a password box.
- A connector's action gets the secret it asks for by name.
- **Arbor: Manage the Vault** changes or removes a secret; **Arbor: Show the Vault's Log** shows who used what.
