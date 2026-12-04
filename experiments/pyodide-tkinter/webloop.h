/* Included by CPython's _tkinter.c to use its existing callback and quit state. */
static PyObject *
web_prepare_app(PyObject *app)
{
    if (app == NULL) return NULL;
    PyObject *module = PyImport_ImportModule("tkinter.webloop");
    PyObject *yield = module ? PyObject_GetAttrString(module, "_yield_from_tcl") : NULL;
    Py_XDECREF(module);
    PyObject *registered = yield ? PyObject_CallMethod(app, "createcommand", "sO",
            "::tkinter_webloop_yield", yield) : NULL;
    Py_XDECREF(yield);
    if (registered == NULL) {
        Py_DECREF(app);
        return NULL;
    }
    Py_DECREF(registered);
    return app;
}

static PyObject *
web_mainloop(PyObject *app, int threshold)
{
    PyObject *module = PyImport_ImportModule("tkinter.webloop");
    if (module == NULL) return NULL;
    PyObject *result = PyObject_CallMethod(module, "_run_sync", "Oi", app, threshold);
    Py_DECREF(module);
    return result;
}

static PyObject *
web_set_dispatching(TkappObject *app, PyObject *args)
{
    CHECK_TCL_APPARTMENT(app);
    int active, reset_quit;
    if (!PyArg_ParseTuple(args, "pp", &active, &reset_quit)) return NULL;
    app->dispatching = active;
    if (reset_quit) quitMainLoop = 0;
    Py_RETURN_NONE;
}

static PyObject *
web_loop_active(TkappObject *app, PyObject *arg)
{
    CHECK_TCL_APPARTMENT(app);
    int threshold = PyLong_AsInt(arg);
    if (PyErr_Occurred() || PyErr_CheckSignals() < 0) return NULL;
    if (errorInCmd) {
        errorInCmd = 0;
        PyErr_SetRaisedException(excInCmd);
        excInCmd = NULL;
        return NULL;
    }
    return PyBool_FromLong(!quitMainLoop && Tk_GetNumMainWindows() > threshold);
}

#define WEBLOOP_METHODS \
    {"_set_dispatching", (PyCFunction)web_set_dispatching, METH_VARARGS, NULL}, \
    {"_loop_active", (PyCFunction)web_loop_active, METH_O, NULL},
