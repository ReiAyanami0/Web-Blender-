/*
 * Libère la mémoire graphique des tampons et textures que Blender n'utilise plus.
 *
 * Le code de liaison WebGPU d'Emscripten (emdawnwebgpu) ne détruit jamais un GPUBuffer ni
 * une GPUTexture : quand Blender lâche l'objet, il oublie seulement sa référence JavaScript
 * et attend le ramasse-miettes. Celui-ci ne voit que de petits objets JavaScript, pas la
 * mémoire graphique derrière : pendant un zoom, Blender en lâche des centaines de Mo
 * qui ne reviennent pas, jusqu'à ce que l'iPhone ferme la page.
 *
 * Ce script rend à destroy() ce que Dawn natif fait avec ses compteurs de références :
 * - un objet que garde encore un groupe de liaisons (bind group) ou une vue de texture
 *   attend que ceux-ci soient lâchés à leur tour ;
 * - un encodeur de commandes ouvert quand Blender l'a lâché peut encore s'en servir :
 *   la destruction attend que tous ceux-là soient envoyés à la file (queue.submit) ou
 *   abandonnés. Blender en garde parfois un ouvert pendant des dizaines d'envois ;
 * - un tampon en cours de mappage attend la fin du mappage ;
 * - la texture du canvas n'est jamais détruite : c'est le canvas qui la gère.
 *
 * web-patch.mjs le recopie dans blender.js, que chaque worker charge.
 */
function webBlenderGpuReclaimer(reclaimable) {
  var holders = new Map(); // tampon ou texture → nombre d'objets vivants qui le gardent
  var holds = new WeakMap(); // groupe de liaisons ou vue → tampons et textures gardés
  var textureOf = new WeakMap(); // vue → sa texture
  var letGo = new Set(); // lâchés par Blender mais encore gardés
  var kept = new WeakSet(); // jamais détruits
  var open = new Set(); // encodeurs ouverts : { seq, commands }
  var encoders = new WeakMap(); // encodeur ou tampon de commandes → son entrée
  var seq = 0; // numéro du prochain encodeur
  var due = []; // { object, seq } : à détruire quand plus aucun encodeur d'avant `seq` n'est ouvert

  function schedule(object) {
    due.push({ object: object, seq: seq });
  }

  function unhold(object) {
    var n = holders.get(object) - 1;
    if (n > 0) return holders.set(object, n);
    holders.delete(object);
    if (letGo.delete(object)) schedule(object);
  }

  /** `holder` garde `resources` (vues comprises) tant que Blender ne l'a pas lâché. */
  function hold(holder, resources) {
    var list = [];
    for (var i = 0; i < resources.length; i++) {
      var r = resources[i] && (textureOf.get(resources[i]) || resources[i]);
      if (r && reclaimable(r)) {
        list.push(r);
        holders.set(r, (holders.get(r) || 0) + 1);
      }
    }
    if (list.length) holds.set(holder, list);
  }

  function oldestOpen() {
    var oldest = Infinity;
    open.forEach(function (e) {
      if (e.seq < oldest) oldest = e.seq;
    });
    return oldest;
  }

  return {
    hold: hold,
    /** `view` est une vue de `texture`. */
    view: function (view, texture) {
      textureOf.set(view, texture);
      hold(view, [texture]);
    },
    keep: function (object) {
      kept.add(object);
    },
    /** Un encodeur de commandes vient d'être créé. */
    encoder: function (encoder) {
      var e = { seq: seq++, commands: null };
      open.add(e);
      encoders.set(encoder, e);
    },
    /** `encoder` a produit le tampon `commands`, ouvert jusqu'à son envoi. */
    finished: function (encoder, commands) {
      var e = encoders.get(encoder);
      if (!e) return;
      e.commands = commands;
      encoders.set(commands, e);
    },
    /** Blender a lâché `object`. */
    release: function (object) {
      if (!object) return;
      var e = encoders.get(object);
      if (e) {
        encoders.delete(object);
        // un encodeur lâché après finish() laisse ouvert son tampon de commandes
        if (object === e.commands || !e.commands) open.delete(e);
      }
      var list = holds.get(object);
      if (list) {
        holds.delete(object);
        for (var i = 0; i < list.length; i++) unhold(list[i]);
      }
      if (!reclaimable(object) || kept.has(object)) return;
      if (holders.has(object)) letGo.add(object);
      else schedule(object);
    },
    /** Appelé juste après queue.submit(commands). */
    submitted: function (commands) {
      for (var i = 0; i < commands.length; i++) {
        var e = commands[i] && encoders.get(commands[i]);
        if (e) open.delete(e);
      }
      var oldest = oldestOpen();
      var later = [];
      for (var j = 0; j < due.length; j++) {
        var entry = due[j];
        if (entry.seq > oldest || entry.object.mapState === 'pending') {
          later.push(entry);
          continue;
        }
        try {
          entry.object.destroy();
        } catch (err) {
          // appareil perdu : il n'y a plus rien à libérer
        }
      }
      due = later;
    },
  };
}
