import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import '../../../core/network/api_client.dart';
import '../../../core/widgets/guide_glass.dart';
import '../../../core/widgets/view_helpers.dart';

class ChangePasswordScreen extends StatefulWidget {
  const ChangePasswordScreen({
    super.key,
    required this.onSubmit,
    this.onLogout,
    this.onSessionExpired,
  });

  final Future<void> Function(String current, String password, String confirm)
      onSubmit;
  final Future<void> Function()? onLogout;
  final Future<void> Function()? onSessionExpired;

  @override
  State<ChangePasswordScreen> createState() => _ChangePasswordScreenState();
}

class _ChangePasswordScreenState extends State<ChangePasswordScreen> {
  final _form = GlobalKey<FormState>();
  final _current = TextEditingController();
  final _password = TextEditingController();
  final _confirm = TextEditingController();
  final _visible = [false, false, false];
  bool _busy = false;
  String? _error;

  bool get _required => widget.onLogout != null;

  @override
  void dispose() {
    _current.dispose();
    _password.dispose();
    _confirm.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_busy || !_form.currentState!.validate()) return;
    FocusScope.of(context).unfocus();
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await widget.onSubmit(_current.text, _password.text, _confirm.text);
      if (!mounted) return;
      if (!_required) {
        TextInput.finishAutofillContext();
        Navigator.of(context).pop(true);
      }
    } catch (error) {
      if (!mounted) return;
      if (error is ApiFailure &&
          error.statusCode == 401 &&
          widget.onSessionExpired != null) {
        await widget.onSessionExpired!();
        return;
      }
      setState(() => _error = readableError(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _logout() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await widget.onLogout!();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Widget _field(
    int index,
    String label,
    TextEditingController controller,
    String? Function(String?) validate,
  ) =>
      TextFormField(
        controller: controller,
        enabled: !_busy,
        obscureText: !_visible[index],
        autocorrect: false,
        enableSuggestions: false,
        autofillHints: [
          index == 0 ? AutofillHints.password : AutofillHints.newPassword
        ],
        textInputAction:
            index == 2 ? TextInputAction.done : TextInputAction.next,
        onFieldSubmitted: index == 2 ? (_) => _submit() : null,
        validator: validate,
        decoration: InputDecoration(
          labelText: label,
          border: const OutlineInputBorder(),
          suffixIcon: IconButton(
            tooltip: _visible[index]
                ? 'Ẩn ${label.toLowerCase()}'
                : 'Hiện ${label.toLowerCase()}',
            onPressed: _busy
                ? null
                : () => setState(() => _visible[index] = !_visible[index]),
            icon:
                Icon(_visible[index] ? Icons.visibility_off : Icons.visibility),
          ),
        ),
      );

  @override
  Widget build(BuildContext context) => PopScope(
        canPop: !_required && !_busy,
        child: Scaffold(
          appBar: AppBar(
            automaticallyImplyLeading: !_required && !_busy,
            title: Text(_required ? 'Đổi mật khẩu lần đầu' : 'Đổi mật khẩu'),
          ),
          body: SafeArea(
            child: SingleChildScrollView(
              padding: const EdgeInsets.all(20),
              child: Center(
                child: ConstrainedBox(
                  constraints: const BoxConstraints(maxWidth: 460),
                  child: GuideGlass(
                    padding: const EdgeInsets.all(20),
                    child: AutofillGroup(
                      onDisposeAction: AutofillContextAction.cancel,
                      child: Form(
                        key: _form,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: [
                            if (_required) ...[
                              const Text(
                                  'Tài khoản đang dùng mật khẩu tạm. Hãy đặt mật khẩu riêng để tiếp tục.'),
                              const SizedBox(height: 20),
                            ],
                            _field(
                                0,
                                'Mật khẩu hiện tại',
                                _current,
                                (value) => value == null || value.isEmpty
                                    ? 'Nhập mật khẩu hiện tại.'
                                    : null),
                            const SizedBox(height: 16),
                            _field(1, 'Mật khẩu mới', _password, (value) {
                              if (value == null ||
                                  value.trim().isEmpty ||
                                  value.length < 8 ||
                                  value.length > 128) {
                                return 'Mật khẩu mới phải từ 8 đến 128 ký tự.';
                              }
                              return value == _current.text
                                  ? 'Mật khẩu mới phải khác mật khẩu hiện tại.'
                                  : null;
                            }),
                            const SizedBox(height: 16),
                            _field(
                                2,
                                'Xác nhận mật khẩu mới',
                                _confirm,
                                (value) => value == null ||
                                        value.isEmpty ||
                                        value != _password.text
                                    ? 'Xác nhận mật khẩu không khớp.'
                                    : null),
                            if (_error != null) ...[
                              const SizedBox(height: 16),
                              Semantics(
                                liveRegion: true,
                                child: Text(_error!,
                                    style: TextStyle(
                                        color: Theme.of(context)
                                            .colorScheme
                                            .error)),
                              ),
                            ],
                            const SizedBox(height: 20),
                            FilledButton(
                              onPressed: _busy ? null : _submit,
                              child: Text(
                                  _busy ? 'Đang xử lý…' : 'Lưu mật khẩu mới'),
                            ),
                            if (_required)
                              TextButton(
                                onPressed: _busy ? null : _logout,
                                child: const Text('Đăng xuất'),
                              ),
                          ],
                        ),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ),
        ),
      );
}
