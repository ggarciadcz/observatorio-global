/* dc-lite: motor mínimo para ejecutar las plantillas del demo (sc-if, sc-for, {{ruta.punteada}}, eventos)
   fuera de Claude Design. Sin dependencias. */
(function () {
  'use strict';

  function lookup(scope, path) {
    var parts = path.split('.');
    var v = scope[parts[0]];
    for (var i = 1; i < parts.length; i++) {
      if (v == null) return undefined;
      v = v[parts[i]];
    }
    return v;
  }
  function truthy(v) { return !(v == null || v === false || v === 0 || v === '' || (typeof v === 'number' && isNaN(v))); }
  var HOLE = /\{\{\s*([\w.]+)\s*\}\}/g;
  function interp(str, scope) {
    return str.replace(HOLE, function (m, p) {
      var v = lookup(scope, p);
      return v == null || v === false ? '' : String(v);
    });
  }
  var EVENTS = { onclick: 'click', onchange: 'change', onfocus: 'focus', onmouseenter: 'enter', onmouseleave: 'leave' };

  /* plantilla + valores -> árbol virtual (elementos DOM sueltos) */
  function expand(nodes, scope, parent) {
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.nodeType === 3) { parent.appendChild(document.createTextNode(interp(n.data, scope))); continue; }
      if (n.nodeType !== 1) continue;
      var tag = n.nodeName.toLowerCase();
      if (tag === 'sc-for') {
        var list = lookup(scope, (n.getAttribute('list') || '').replace(/[{}\s]/g, '')) || [];
        var as = n.getAttribute('as') || 'item';
        for (var k = 0; k < list.length; k++) {
          var s2 = Object.create(scope); s2[as] = list[k];
          expand(n.childNodes, s2, parent);
        }
        continue;
      }
      if (tag === 'sc-if') {
        if (truthy(lookup(scope, (n.getAttribute('value') || '').replace(/[{}\s]/g, '')))) expand(n.childNodes, scope, parent);
        continue;
      }
      var el = n.cloneNode(false);
      var attrs = Array.prototype.slice.call(el.attributes);
      for (var a = 0; a < attrs.length; a++) {
        var nm = attrs[a].name, val = attrs[a].value;
        if (nm.indexOf('hint-placeholder') === 0) { el.removeAttribute(nm); continue; }
        if (EVENTS[nm]) {
          el.removeAttribute(nm);
          var fn = lookup(scope, val.replace(/[{}\s]/g, ''));
          if (typeof fn === 'function') { el._h = el._h || {}; el._h[EVENTS[nm]] = fn; }
          continue;
        }
        if (val.indexOf('{{') >= 0) el.setAttribute(nm, interp(val, scope));
      }
      expand(n.childNodes, scope, el);
      parent.appendChild(el);
    }
  }

  /* reconciliador: aplica a los nodos reales solo lo que cambió respecto al render anterior */
  var H = new WeakMap();
  function adopt(live, next) {
    if (next._h) H.set(live, next._h);
    for (var i = 0; i < next.childNodes.length; i++) adopt(live.childNodes[i], next.childNodes[i]);
  }
  function patchChildren(live, prev, next) {
    var pl = prev.childNodes.length, nl = next.childNodes.length, min = Math.min(pl, nl), i;
    for (i = 0; i < min; i++) patchNode(live.childNodes[i], prev.childNodes[i], next.childNodes[i], live);
    for (i = nl; i < pl; i++) live.removeChild(live.childNodes[nl]);
    for (i = pl; i < nl; i++) { var c = next.childNodes[i].cloneNode(true); live.appendChild(c); adopt(c, next.childNodes[i]); }
  }
  function patchNode(live, prev, next, parent) {
    if (prev.nodeType !== next.nodeType || prev.nodeName !== next.nodeName) {
      var c = next.cloneNode(true); parent.replaceChild(c, live); adopt(c, next); return;
    }
    if (next.nodeType === 3) { if (prev.data !== next.data) live.data = next.data; return; }
    var i, at;
    for (i = 0; i < next.attributes.length; i++) {
      at = next.attributes[i];
      if (prev.getAttribute(at.name) !== at.value) {
        live.setAttribute(at.name, at.value);
        if (live.nodeName === 'INPUT' && at.name === 'value') live.value = at.value;
      }
    }
    for (i = 0; i < prev.attributes.length; i++) {
      at = prev.attributes[i];
      if (!next.hasAttribute(at.name)) live.removeAttribute(at.name);
    }
    if (next._h) H.set(live, next._h); else H.delete(live);
    patchChildren(live, prev, next);
  }

  /* base de los componentes */
  function DCLogic(props) { this.props = props || {}; this.state = {}; this._q = false; this._cbs = []; }
  DCLogic.prototype.setState = function (p, cb) {
    var n = typeof p === 'function' ? p(this.state, this.props) : p;
    this.state = Object.assign({}, this.state, n);
    this._sched(cb);
  };
  DCLogic.prototype.forceUpdate = function (cb) { this._sched(cb); };
  DCLogic.prototype._sched = function (cb) {
    var self = this;
    if (cb) this._cbs.push(cb);
    if (this._q) return;
    this._q = true;
    Promise.resolve().then(function () {
      self._q = false;
      self._render();
      var cbs = self._cbs; self._cbs = [];
      cbs.forEach(function (f) { f(); });
      if (self.componentDidUpdate) self.componentDidUpdate();
    });
  };
  DCLogic.prototype._render = function () {
    var vals = this.renderVals();
    var next = document.createElement('div');
    expand(this._tpl.content.childNodes, vals, next);
    if (!this._prev) {
      while (this._root.firstChild) this._root.removeChild(this._root.firstChild);
      for (var i = 0; i < next.childNodes.length; i++) {
        var c = next.childNodes[i].cloneNode(true);
        this._root.appendChild(c); adopt(c, next.childNodes[i]);
      }
    } else {
      patchChildren(this._root, this._prev, next);
    }
    this._prev = next;
  };

  function bubble(e, root, key, test) {
    var n = e.target;
    while (n && n !== root.parentNode) {
      var h = H.get(n);
      if (h && h[key] && (!test || test(n))) h[key].call(null, e);
      n = n.parentNode;
    }
  }
  window.DCLogic = DCLogic;
  window.dcMount = function (Component, tpl, root, props) {
    var inst = new Component(props || {});
    inst._tpl = tpl; inst._root = root;
    root.addEventListener('click', function (e) { bubble(e, root, 'click'); });
    root.addEventListener('input', function (e) { bubble(e, root, 'change'); });
    root.addEventListener('focusin', function (e) { bubble(e, root, 'focus'); });
    root.addEventListener('mouseover', function (e) { bubble(e, root, 'enter', function (n) { return !n.contains(e.relatedTarget); }); });
    root.addEventListener('mouseout', function (e) { bubble(e, root, 'leave', function (n) { return !n.contains(e.relatedTarget); }); });
    inst._render();
    if (inst.componentDidMount) inst.componentDidMount();
    window.__dc = inst;
    return inst;
  };
})();
