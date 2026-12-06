import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:tripops_guide/app/guide_shell.dart';
import 'package:tripops_guide/core/network/api_client.dart';
import 'package:tripops_guide/features/assigned_tours/data/guide_repository.dart';
import 'package:tripops_guide/features/assigned_tours/domain/booking_models.dart';
import 'package:tripops_guide/features/auth/data/auth_repository.dart';
import 'package:tripops_guide/features/auth/domain/guide_account.dart';
import 'package:tripops_guide/features/auth/presentation/guide_entry.dart';

class _Api implements TripOpsApi {
  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Auth implements AuthRepository {
  @override
  final TripOpsApi api = _Api();
  bool needsChange = true;
  bool signedIn;
  int submissions = 0;
  bool loseChangeResponse = false;

  _Auth({this.signedIn = true});

  GuideAccount get account => GuideAccount.fromJson({
        'id': '1',
        'name': 'Guide',
        'email': 'guide@example.test',
        'role': 'guide',
        'mustChangePassword': needsChange,
      });

  @override
  Future<GuideAccount?> restore() async => signedIn ? account : null;

  @override
  Future<GuideAccount> login(String email, String password) async {
    signedIn = true;
    return account;
  }

  @override
  Future<void> changePassword(
      String current, String password, String confirm) async {
    submissions++;
    if (current != 'Temporary123!') {
      throw const ApiFailure('Mật khẩu hiện tại không đúng.', statusCode: 400);
    }
    needsChange = false;
    if (loseChangeResponse) {
      throw const ApiFailure('Mất phản hồi.');
    }
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Guides implements GuideRepository {
  int loads = 0;

  @override
  Future<List<BookingSummary>> allBookings() async {
    loads++;
    return [];
  }

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  testWidgets(
      'restored temporary session must change password before loading tours',
      (tester) async {
    final auth = _Auth();
    final guides = _Guides();
    await tester
        .pumpWidget(MaterialApp(home: GuideEntry(auth: auth, guides: guides)));
    await tester.pumpAndSettle();

    expect(find.text('Đổi mật khẩu lần đầu'), findsOneWidget);
    expect(guides.loads, 0);
    expect(find.byType(GuideShell), findsNothing);

    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'WrongPass!');
    await tester.enterText(fields.at(1), 'Personal456!');
    await tester.enterText(fields.at(2), 'Personal456!');
    final save = find.widgetWithText(FilledButton, 'Lưu mật khẩu mới');
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(find.text('Mật khẩu hiện tại không đúng.'), findsOneWidget);
    expect(guides.loads, 0);

    await tester.ensureVisible(fields.at(0));
    await tester.enterText(fields.at(0), 'Temporary123!');
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(auth.submissions, 2);
    expect(find.byType(GuideShell), findsOneWidget);
    expect(guides.loads, 1);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('sign in checks the account flag before opening the guide shell',
      (tester) async {
    final auth = _Auth(signedIn: false);
    final guides = _Guides();
    await tester
        .pumpWidget(MaterialApp(home: GuideEntry(auth: auth, guides: guides)));
    await tester.pumpAndSettle();
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'guide@example.test');
    await tester.enterText(fields.at(1), 'Temporary123!');
    final login = find.byKey(const ValueKey('login-submit'));
    await tester.ensureVisible(login);
    await tester.tap(login);
    await tester.pumpAndSettle();

    expect(find.text('Đổi mật khẩu lần đầu'), findsOneWidget);
    expect(guides.loads, 0);
  });

  testWidgets(
      'onboarding restores the account if change succeeded but the response was lost',
      (tester) async {
    final auth = _Auth()..loseChangeResponse = true;
    final guides = _Guides();
    await tester
        .pumpWidget(MaterialApp(home: GuideEntry(auth: auth, guides: guides)));
    await tester.pumpAndSettle();
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'Temporary123!');
    await tester.enterText(fields.at(1), 'Personal456!');
    await tester.enterText(fields.at(2), 'Personal456!');
    final save = find.widgetWithText(FilledButton, 'Lưu mật khẩu mới');
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(find.byType(GuideShell), findsOneWidget);
    expect(auth.submissions, 1);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('guide can change password voluntarily from the profile',
      (tester) async {
    final auth = _Auth()..needsChange = false;
    final guides = _Guides();
    await tester
        .pumpWidget(MaterialApp(home: GuideEntry(auth: auth, guides: guides)));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cá nhân').last);
    await tester.pumpAndSettle();

    final option = find.widgetWithText(ListTile, 'Đổi mật khẩu');
    await tester.scrollUntilVisible(option, 200);
    await tester.tap(option);
    await tester.pumpAndSettle();
    expect(find.text('Đổi mật khẩu'), findsOneWidget);
    final fields = find.byType(TextFormField);
    await tester.enterText(fields.at(0), 'Temporary123!');
    await tester.enterText(fields.at(1), 'Personal456!');
    await tester.enterText(fields.at(2), 'Personal456!');
    final save = find.widgetWithText(FilledButton, 'Lưu mật khẩu mới');
    await tester.ensureVisible(save);
    await tester.tap(save);
    await tester.pumpAndSettle();
    expect(auth.submissions, 1);
    expect(find.text('Đã đổi mật khẩu.'), findsOneWidget);
    expect(find.byType(GuideShell), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
