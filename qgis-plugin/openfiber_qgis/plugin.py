"""OpenFiber Designer — QGIS 3 Two-Way Sync Plugin (Pull & Push via REST GeoJSON API)."""

import json
import os
import tempfile
import urllib.request
import urllib.error

from qgis.PyQt.QtCore import QVariant
from qgis.PyQt.QtGui import QColor
from qgis.PyQt.QtWidgets import QAction, QInputDialog, QMessageBox
from qgis.core import (
    QgsCategorizedSymbolRenderer,
    QgsFeature,
    QgsField,
    QgsGeometry,
    QgsLineSymbol,
    QgsMarkerSymbol,
    QgsPointXY,
    QgsProject,
    QgsRendererCategory,
    QgsVectorLayer,
)

DEFAULT_API_BASE = "http://127.0.0.1:3456"


class OpenFiberQgisPlugin:
    def __init__(self, iface):
        self.iface = iface
        self.api_base = DEFAULT_API_BASE
        self.active_project_id = "demo-ftth-kemang"
        self.actions = []
        self.menu = "&OpenFiber Designer"

    def initGui(self):
        act_pull = QAction("Pull Proyek dari OpenFiber Web", self.iface.mainWindow())
        act_pull.triggered.connect(self.pull_from_web)
        self.iface.addPluginToMenu(self.menu, act_pull)
        self.iface.addToolBarIcon(act_pull)
        self.actions.append(act_pull)

        act_push = QAction("Push Revisi ke OpenFiber Web", self.iface.mainWindow())
        act_push.triggered.connect(self.push_to_web)
        self.iface.addPluginToMenu(self.menu, act_push)
        self.iface.addToolBarIcon(act_push)
        self.actions.append(act_push)

    def unload(self):
        for act in self.actions:
            self.iface.removePluginMenu(self.menu, act)
            self.iface.removeToolBarIcon(act)
        self.actions = []

    def _http_json(self, path, method="GET", payload=None):
        url = f"{self.api_base.rstrip('/')}{path}"
        data = json.dumps(payload).encode("utf-8") if payload is not None else None
        req = urllib.request.Request(
            url,
            data=data,
            method=method,
            headers={"Content-Type": "application/json"},
        )
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def pull_from_web(self):
        try:
            url_input, ok = QInputDialog.getText(
                self.iface.mainWindow(),
                "OpenFiber Server",
                "URL OpenFiber Web Studio:",
                text=self.api_base,
            )
            if not ok or not url_input.strip():
                return
            self.api_base = url_input.strip()

            projects = self._http_json("/api/projects").get("projects", [])
            if not projects:
                QMessageBox.warning(self.iface.mainWindow(), "OpenFiber", "Belum ada proyek di server.")
                return

            labels = [f"{p['id']} — {p['name']}" for p in projects]
            choice, ok = QInputDialog.getItem(
                self.iface.mainWindow(),
                "Pilih Proyek OpenFiber",
                "Proyek yang akan ditarik ke QGIS:",
                labels,
                0,
                False,
            )
            if not ok:
                return
            project_id = choice.split(" — ")[0].strip()
            self.active_project_id = project_id

            geo = self._http_json(f"/api/projects/{project_id}/geojson")
            self._load_layers_from_geojson(project_id, geo)
            QMessageBox.information(
                self.iface.mainWindow(),
                "OpenFiber Sync",
                f"Berhasil menarik proyek '{project_id}' ke layer OpenFiber_Nodes & OpenFiber_Cables.",
            )
        except Exception as exc:
            QMessageBox.critical(self.iface.mainWindow(), "OpenFiber Pull Error", str(exc))

    def _load_layers_from_geojson(self, project_id, geo):
        # Remove existing layers for this project if present
        for name in ("OpenFiber_Nodes", "OpenFiber_Cables"):
            for lyr in QgsProject.instance().mapLayersByName(name):
                QgsProject.instance().removeMapLayer(lyr.id())

        node_layer = QgsVectorLayer("Point?crs=EPSG:4326", "OpenFiber_Nodes", "memory")
        node_dp = node_layer.dataProvider()
        node_dp.addAttributes([
            QgsField("id", QVariant.String),
            QgsField("nodeType", QVariant.String),
            QgsField("code", QVariant.String),
            QgsField("name", QVariant.String),
            QgsField("status", QVariant.String),
            QgsField("notes", QVariant.String),
        ])
        node_layer.updateFields()

        cable_layer = QgsVectorLayer("LineString?crs=EPSG:4326", "OpenFiber_Cables", "memory")
        cable_dp = cable_layer.dataProvider()
        cable_dp.addAttributes([
            QgsField("id", QVariant.String),
            QgsField("cableType", QVariant.String),
            QgsField("code", QVariant.String),
            QgsField("name", QVariant.String),
            QgsField("cores", QVariant.Int),
            QgsField("installMode", QVariant.String),
            QgsField("slackPct", QVariant.Double),
            QgsField("fromNodeId", QVariant.String),
            QgsField("toNodeId", QVariant.String),
            QgsField("status", QVariant.String),
            QgsField("notes", QVariant.String),
        ])
        cable_layer.updateFields()

        node_feats = []
        cable_feats = []
        for f in geo.get("features", []):
            geom = f.get("geometry") or {}
            p = f.get("properties") or {}
            gtype = geom.get("type")
            coords = geom.get("coordinates") or []
            if gtype == "Point" and len(coords) >= 2:
                feat = QgsFeature(node_layer.fields())
                feat.setGeometry(QgsGeometry.fromPointXY(QgsPointXY(coords[0], coords[1])))
                feat.setAttributes([
                    str(p.get("id", "")),
                    str(p.get("nodeType", "POLE")),
                    str(p.get("code", "")),
                    str(p.get("name", "")),
                    str(p.get("status", "PLANNING")),
                    str(p.get("notes", "")),
                ])
                node_feats.append(feat)
            elif gtype == "LineString" and len(coords) >= 2:
                feat = QgsFeature(cable_layer.fields())
                pts = [QgsPointXY(c[0], c[1]) for c in coords]
                feat.setGeometry(QgsGeometry.fromPolylineXY(pts))
                feat.setAttributes([
                    str(p.get("id", "")),
                    str(p.get("cableType", "DISTRIBUTION")),
                    str(p.get("code", "")),
                    str(p.get("name", "")),
                    int(p.get("cores", 12) or 12),
                    str(p.get("installMode", "AERIAL")),
                    float(p.get("slackPct", 10.0) or 10.0),
                    str(p.get("fromNodeId") or ""),
                    str(p.get("toNodeId") or ""),
                    str(p.get("status", "PLANNING")),
                    str(p.get("notes", "")),
                ])
                cable_feats.append(feat)

        node_dp.addFeatures(node_feats)
        cable_dp.addFeatures(cable_feats)
        self._apply_symbology(node_layer, cable_layer)

        QgsProject.instance().addMapLayer(cable_layer)
        QgsProject.instance().addMapLayer(node_layer)
        self.iface.mapCanvas().setExtent(node_layer.extent())
        self.iface.mapCanvas().refresh()

    def _apply_symbology(self, node_layer, cable_layer):
        node_palette = {
            "OLT": ("#ef4444", 5.5),
            "ODC": ("#f97316", 4.8),
            "CLOSURE": ("#a855f7", 4.2),
            "ODP": ("#22c55e", 4.2),
            "POLE": ("#cbd5e1", 3.0),
            "MANHOLE": ("#06b6d4", 3.8),
            "ONT": ("#38bdf8", 3.4),
        }
        node_cats = []
        for ntype, (hex_col, size) in node_palette.items():
            sym = QgsMarkerSymbol.createSimple({"color": hex_col, "size": str(size), "outline_color": "#0f172a"})
            node_cats.append(QgsRendererCategory(ntype, sym, ntype))
        node_layer.setRenderer(QgsCategorizedSymbolRenderer("nodeType", node_cats))

        cable_palette = {
            "FEEDER": ("#ef4444", 1.3),
            "DISTRIBUTION": ("#38bdf8", 0.9),
            "DROP": ("#22c55e", 0.6),
            "DUCT": ("#f59e0b", 1.8),
        }
        cable_cats = []
        for ctype, (hex_col, width) in cable_palette.items():
            sym = QgsLineSymbol.createSimple({"color": hex_col, "width": str(width)})
            cable_cats.append(QgsRendererCategory(ctype, sym, ctype))
        cable_layer.setRenderer(QgsCategorizedSymbolRenderer("cableType", cable_cats))

    def push_to_web(self):
        try:
            node_layers = QgsProject.instance().mapLayersByName("OpenFiber_Nodes")
            cable_layers = QgsProject.instance().mapLayersByName("OpenFiber_Cables")
            if not node_layers and not cable_layers:
                QMessageBox.warning(
                    self.iface.mainWindow(),
                    "OpenFiber Push",
                    "Layer OpenFiber_Nodes / OpenFiber_Cables tidak ditemukan. Jalankan Pull terlebih dahulu.",
                )
                return

            features = []
            for lyr in node_layers:
                for feat in lyr.getFeatures():
                    geom = feat.geometry()
                    if geom.isNull():
                        continue
                    pt = geom.asPoint()
                    features.append({
                        "type": "Feature",
                        "geometry": {"type": "Point", "coordinates": [round(pt.x(), 6), round(pt.y(), 6)]},
                        "properties": {
                            "id": feat["id"] or None,
                            "nodeType": feat["nodeType"] or "POLE",
                            "code": feat["code"] or "QGIS-NODE",
                            "name": feat["name"] or "Node QGIS",
                            "status": feat["status"] or "PLANNING",
                            "notes": feat["notes"] or "",
                        },
                    })

            for lyr in cable_layers:
                for feat in lyr.getFeatures():
                    geom = feat.geometry()
                    if geom.isNull():
                        continue
                    line = geom.asPolyline()
                    if len(line) < 2:
                        continue
                    features.append({
                        "type": "Feature",
                        "geometry": {
                            "type": "LineString",
                            "coordinates": [[round(p.x(), 6), round(p.y(), 6)] for p in line],
                        },
                        "properties": {
                            "id": feat["id"] or None,
                            "cableType": feat["cableType"] or "DISTRIBUTION",
                            "code": feat["code"] or "QGIS-CBL",
                            "name": feat["name"] or "Kabel QGIS",
                            "cores": int(feat["cores"] or 12),
                            "installMode": feat["installMode"] or "AERIAL",
                            "slackPct": float(feat["slackPct"] or 10.0),
                            "fromNodeId": feat["fromNodeId"] or None,
                            "toNodeId": feat["toNodeId"] or None,
                            "status": feat["status"] or "PLANNING",
                            "notes": feat["notes"] or "",
                        },
                    })

            res = self._http_json(
                f"/api/projects/{self.active_project_id}/sync-geojson",
                method="POST",
                payload={"type": "FeatureCollection", "features": features},
            )
            QMessageBox.information(
                self.iface.mainWindow(),
                "OpenFiber Push Berhasil",
                f"Sinkronisasi selesai ke proyek '{self.active_project_id}': "
                f"{res.get('upsertedNodes', 0)} node & {res.get('upsertedCables', 0)} kabel diperbarui di Web Studio.",
            )
        except Exception as exc:
            QMessageBox.critical(self.iface.mainWindow(), "OpenFiber Push Error", str(exc))
