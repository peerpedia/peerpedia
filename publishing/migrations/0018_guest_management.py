from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('publishing', '0017_wiki'),
    ]

    operations = [
        migrations.AddField(
            model_name='paper',
            name='management_digest',
            field=models.CharField(editable=False, max_length=64, null=True),
        ),
    ]
