# Get Started with NaN Builders

## 1. Install & Enable

The extension installs from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=svg153.nan-builders-vscode). Once installed, open the Command Palette (`Ctrl+Shift+P`) and search for "NaN Builders" to see available commands.

## 2. Configure Your API Key

Store your NaN Builders API key securely using the **NaN Builders: Manage Provider** command. The key is stored in VS Code's `SecretStorage` — never in settings or files.

**Quick configuration:**

1. Open Command Palette (`Ctrl+Shift+P`)
2. Type `NaN Builders: Manage Provider` and press Enter
3. Paste your API key when prompted
4. Click "Save" in the provider dashboard that opens

## 3. Choose a Chat Model

Open the Chat view (`Ctrl+Shift+M`) and select the NaN Builders vendor from the model picker dropdown. You can also list all available models with **NaN Builders: Show Models**.

## 4. Enable Inline Completions (optional)

Activate ghost-text inline completions in Settings (`Ctrl+,`), search for `NaN Builders: Completion Model`, and enter a model ID. Completions are opt-in and will only appear for the selected model.

## 5. Monitor Status

Check the status bar for usage info, or open **NaN Builders: Show Diagnostics** for a full snapshot of the current session.