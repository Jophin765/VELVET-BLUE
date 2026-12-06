from django import forms

from . import videoinfo


class TrackEditForm(forms.Form):
    title = forms.CharField(max_length=300)
    artist = forms.CharField(max_length=200)
    album = forms.CharField(max_length=200, required=False)
    genre = forms.CharField(max_length=100, required=False)
    track_number = forms.IntegerField(min_value=1, max_value=999, required=False)
    year = forms.IntegerField(min_value=1000, max_value=2999, required=False)
    lyrics = forms.FileField(required=False)
    remove_lyrics = forms.BooleanField(required=False)
    # VELVET VISUALS
    video = forms.FileField(required=False)
    remove_video = forms.BooleanField(required=False)

    def clean_video(self):
        f = self.cleaned_data.get("video")
        if not f:
            return None
        try:
            f.video_info = videoinfo.inspect(f)       # validated BEFORE anything is stored
        except videoinfo.VideoError as exc:
            raise forms.ValidationError(str(exc))
        return f
