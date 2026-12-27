/** @returns {void} */
(() => {
  const key = document.getElementById("management-key");
  const button = document.getElementById("copy-key");
  button.hidden = false;
  /** @returns {Promise<void>} */
  async function copyKey() {
    key.select();
    try {
      await navigator.clipboard.writeText(key.value);
      button.textContent = "Key copied";
    } catch {
      button.textContent = "Copy selected text";
    }
  }
  button.addEventListener("click", copyKey);
})();
