    /* Shared by the chat-pane scripts (spliced in by Rust). Runs `apply` once
       now, then 80 ms after DOM changes (coalesced), after DOMContentLoaded and
       load, and once more at 400 ms. `options` are the MutationObserver options. */
    function gdWatch(apply, options) {
      var scheduled = 0;
      function schedule() {
        if (scheduled) return;
        scheduled = window.setTimeout(function () {
          scheduled = 0;
          apply();
        }, 80);
      }
      apply();
      var obs = new MutationObserver(schedule);
      if (document.documentElement) obs.observe(document.documentElement, options);
      document.addEventListener("DOMContentLoaded", schedule);
      window.addEventListener("load", schedule);
      window.setTimeout(schedule, 400);
    }
