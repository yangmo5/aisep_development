// demo 自定义模块：可点击计数，并通过 api.setMetric 同步「点击数」指标；
// 同时监听 spec 里按钮 emit=reset 的事件，演示事件总线用法。
AisepModules.define("counter", function (api) {
  var count = 0;
  var listeners = [];
  var valueEl = null;
  var logEl = null;

  function total() {
    return Object.keys(api.data.metrics).length;
  }

  function paint() {
    if (valueEl) valueEl.textContent = String(count);
    api.setMetric("点击数", count);
    if (logEl) logEl.textContent = "已点击 " + count + " 次；当前指标项 " + total() + " 个。";
  }

  function bump() {
    count += 1;
    paint();
    api.log("计数器 +1，当前为 " + count);
    if (count % 5 === 0) api.emit("milestone", { count: count });
  }

  function reset() {
    count = 0;
    paint();
    api.log("计数器已重置");
  }

  function mount(el) {
    var wrap = document.createElement("div");
    wrap.setAttribute("style", "display:flex;flex-wrap:wrap;align-items:center;gap:12px;");

    var label = document.createElement("span");
    label.textContent = "点击计数：";
    label.style.color = "#475569";

    valueEl = document.createElement("strong");
    valueEl.textContent = "0";
    valueEl.setAttribute("data-role", "counter-value");
    valueEl.style.fontSize = "22px";
    valueEl.style.color = "#1d4ed8";

    var addButton = document.createElement("button");
    addButton.type = "button";
    addButton.className = "rilc-button rilc-button--primary";
    addButton.textContent = "点我 +1";

    var clearButton = document.createElement("button");
    clearButton.type = "button";
    clearButton.className = "rilc-button";
    clearButton.textContent = "清零";

    logEl = document.createElement("span");
    logEl.style.color = "#6b7280";
    logEl.style.fontSize = "13px";

    function onAdd() {
      bump();
    }

    function onClear() {
      reset();
    }

    addButton.addEventListener("click", onAdd);
    clearButton.addEventListener("click", onClear);

    // spec 中按钮 emit=reset 时，通过事件总线把计数器清零
    listeners.push(api.on("reset", function () {
      reset();
    }));
    listeners.push(api.on("row_selected", function (payload) {
      var row = payload && payload.row ? payload.row : null;
      if (row) api.log("表格选中任务：" + String(row["标题"] || row.id || ""));
    }));
    listeners.push(api.on("milestone", function (payload) {
      api.log("里程碑事件：已点击 " + payload.count + " 次");
    }));

    wrap.appendChild(label);
    wrap.appendChild(valueEl);
    wrap.appendChild(addButton);
    wrap.appendChild(clearButton);
    wrap.appendChild(logEl);
    el.appendChild(wrap);

    paint();

    return function unmount() {
      addButton.removeEventListener("click", onAdd);
      clearButton.removeEventListener("click", onClear);
      for (var i = 0; i < listeners.length; i += 1) listeners[i]();
      listeners = [];
      valueEl = null;
      logEl = null;
      api.log("计数器模块已卸载");
    };
  }

  return { mount: mount };
});
