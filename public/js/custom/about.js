$(function() {
    console.info("[info] about.js is running.");

    // Compares ids instead of building a selector: a title can contain any character.
    function showNRCPhoto(id) {
        $(".NRC-photo").hide().filter(function() {
            return this.id === id;
        }).show();
    }

    $("[data-toggle='pill']").click(function(e) {
        var title = e.target.getAttribute("title") || e.target.getAttribute("data-title");
        showNRCPhoto(title.slice(1).replace(" ", "-")); // "#NRC 2017" -> "NRC-2017"
    });

    // Init to first pill
    $("#nrc-menu").children().first().children().click();

    // Bootbox
    $(".btn-delete").click(function(e) {
        var $data = $(e.target);
        var name = $data.data("name");
        var id = $data.data("id");
        var message = "";
        message += "<p>Awardee Name: <strong>" + name + "</strong></p>";
        message += "<p>Are you sure? This record will be <strong>permanently</strong> deleted!</p>";
        bootbox.dialog({
            title: "Remove awardee",
            message: message,
            onEscape: function() {},
            buttons: {
                "Cancel": {
                    className: "btn-default"
                },
                "Delete": {
                    className: "btn-danger",
                    callback: function() {
                        $.ajax({
                            method: "DELETE",
                            url: "/about/BPA",
                            data: { id: id }
                        })
                        .then(function() {
                            $(e.target).closest("tr").remove();
                        })
                        .catch(function(err) {
                            new PNotify({
                                title: "Error",
                                text: err.message,
                                type: "error"
                            });
                        });
                    }
                }
            }
        });
    });
});
