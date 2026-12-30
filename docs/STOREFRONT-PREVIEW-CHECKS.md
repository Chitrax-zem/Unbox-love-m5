# Storefront preview checks

Use the Netlify Deploy Preview for the pull request. Publishing the production branch updates the shared store.

1. Open `/preview/index.html#/` on the preview host in a private window. Check that the welcome heading and Shop gifts link appear while catalogue requests are pending.
2. In browser developer tools, record a reload with the Performance panel and screenshots enabled. Record the first frame showing the heading and links separately from the first product cards. Repeat three times and compare median times on the same device and connection.
3. Click Shop gifts during startup. Confirm the shop stays open after the requests finish. Return home and check for a single heading and visible categories.
4. Repeat at mobile width. Check the menu, scrolling and links.
5. Only use a designated test account for persistence checks. Confirm the preview has an appropriate test database and origin before signing in. Never include account details or secrets in a pull request.

Keep the pull request unmerged until the release is ready.
