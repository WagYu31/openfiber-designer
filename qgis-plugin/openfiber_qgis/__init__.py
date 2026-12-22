def classFactory(iface):
    from .plugin import OpenFiberQgisPlugin
    return OpenFiberQgisPlugin(iface)
