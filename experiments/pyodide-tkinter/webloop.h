/* Included by CPython's _tkinter.c to use its existing callback and quit state. */
static PyObject *
web_pause(int milliseconds)
{
    PyObject *module = PyImport_ImportModule("tkinter.webloop");
    if (module == NULL) return NULL;
    PyObject *result = PyObject_CallMethod(module, "_yield_from_tcl", "i", milliseconds);
    Py_DECREF(module);
    return result;
}

int
WebSleep(Tcl_Interp *interp, int milliseconds, ClientData unused)
{
    (void)unused;
    /* Tcl_AppInit runs with the GIL held. Normal tk.call/eval and event
       dispatch enter Tcl through ENTER_TCL and must restore its owner. */
    int in_tcl = tcl_tstate != NULL;
    if (in_tcl) { ENTER_PYTHON }
    PyObject *result = web_pause(milliseconds);
    if (result == NULL) {
        if (in_tcl) return PythonCmd_Error(interp);
        return TCL_ERROR;
    }
    int cannot_suspend = result == Py_False;
    Py_DECREF(result);
    if (in_tcl) { LEAVE_PYTHON }
    if (cannot_suspend && milliseconds != 0) {
        const char *message = milliseconds > 0
            ? "blocking after requires a suspendable call; use await asyncio.sleep() or after(ms, callback)"
            : "waiting for Tk events requires a suspendable call; use await tkinter.webloop.mainloop_async(root) or dialog_async()";
        Tcl_SetObjResult(interp, Tcl_NewStringObj(message, -1));
        Tcl_SetErrorCode(interp, "TKINTER", "WEBLOOP", "CANNOT_SUSPEND", NULL);
        return TCL_ERROR;
    }
    return TCL_OK;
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
